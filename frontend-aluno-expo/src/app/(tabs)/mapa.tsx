import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Image, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Redirect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { ContentCard } from "@/components/ContentCard";
import { EmptyState, ErrorState, LoadingState, ScreenShell } from "@/components/ScreenShell";
import { useAuth } from "@/context/AuthContext";
import type { AreaRisco, Predio } from "@/lib/types";
import { studentService } from "@/services/studentService";

export default function RiskMapScreen() {
  const { session } = useAuth();
  const [predios, setPredios] = useState<Predio[]>([]);
  const [areas, setAreas] = useState<AreaRisco[]>([]);
  const [buildingId, setBuildingId] = useState<number | null>(null);
  const [floor, setFloor] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    if (!session) return;
    Promise.all([studentService.predios(session.token), studentService.areasRisco(session.token)])
      .then(([buildingData, areaData]) => {
        if (!active) return;
        setPredios(buildingData);
        setAreas(areaData);
        setBuildingId((current) => current ?? buildingData[0]?.id_predio ?? null);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar o mapa de risco."); })
      .finally(() => { if (active) { setLoading(false); setRefreshing(false); } });
    return () => { active = false; };
  }, [reloadKey, session]);

  const buildingAreas = useMemo(() => areas.filter((item) => item.id_predio === buildingId), [areas, buildingId]);
  const floors = useMemo(() => [...new Set(buildingAreas.map((item) => item.andar))].sort((a, b) => a - b), [buildingAreas]);
  const selectedFloor = floor !== null && floors.includes(floor) ? floor : floors[0] ?? null;
  const visibleAreas = buildingAreas.filter((item) => selectedFloor === null || item.andar === selectedFloor);

  if (!session) return <Redirect href="/login" />;
  const refresh = () => { setRefreshing(true); setError(""); setReloadKey((value) => value + 1); };

  return <ScreenShell eyebrow="SEGURANÇA NO CAMPUS" title="Mapa de Risco" subtitle="Áreas e orientações por bloco e andar." refreshing={refreshing} onRefresh={refresh}>
    {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={refresh} /> : <>
      <Text style={styles.filterLabel}>Bloco</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.optionRow}>
        {predios.map((item) => <Pressable key={item.id_predio} onPress={() => { setBuildingId(item.id_predio); setFloor(null); }} style={[styles.locationButton, item.id_predio === buildingId && styles.locationActive]}><Ionicons name="business-outline" size={17} color={item.id_predio === buildingId ? "#fff" : "#344057"} /><Text style={[styles.locationText, item.id_predio === buildingId && styles.locationTextActive]}>{item.nome}</Text></Pressable>)}
      </ScrollView>
      <Text style={styles.filterLabel}>Andar</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.optionRow}>
        {floors.map((item) => <Pressable key={item} onPress={() => setFloor(item)} style={[styles.locationButton, item === selectedFloor && styles.locationActive]}><Text style={[styles.locationText, item === selectedFloor && styles.locationTextActive]}>{item}º andar</Text></Pressable>)}
        {!floors.length && <Text style={styles.noFloor}>Sem andares cadastrados</Text>}
      </ScrollView>
      {visibleAreas.length ? visibleAreas.map((item) => <RiskCard key={item.id_area} item={item} />) : <EmptyState title="Nenhuma área de risco cadastrada" detail="Não há registros para este bloco e andar." />}
    </>}
  </ScreenShell>;
}

function RiskCard({ item }: { item: AreaRisco }) {
  const validImage = isCloudinaryImage(item.imagem_url);
  return <ContentCard style={styles.card}>
    <View style={styles.cardTop}><View style={styles.riskIcon}><Ionicons name="warning-outline" size={19} color="#e30613" /></View><Text style={styles.type}>{item.tipo}</Text><Text style={styles.floor}>{item.andar}º andar</Text></View>
    <Text style={styles.name}>{item.nome}</Text>
    <Text style={styles.orientation}>{item.orientacao_seguranca}</Text>
    <View style={styles.imageFrame}>
      {validImage ? <InteractiveRiskImage key={item.id_area} uri={item.imagem_url!} label={`Imagem da área de risco ${item.nome}`} /> : <View style={styles.imageEmpty}><Ionicons name="image-outline" size={23} color="#8a94a4" /><Text style={styles.imageEmptyText}>Imagem não cadastrada</Text></View>}
    </View>
  </ContentCard>;
}

function InteractiveRiskImage({ uri, label }: { uri: string; label: string }) {
  const { width } = useWindowDimensions();
  const frameWidth = Math.max(220, width - 76);
  const [imageRatio, setImageRatio] = useState(16 / 9);
  const thumbnailHeight = Math.max(150, Math.min(240, frameWidth / imageRatio));
  const [expanded, setExpanded] = useState(false);
  const [viewerSize, setViewerSize] = useState({ width: 0, height: 0 });
  const imageWidth = Math.min(viewerSize.width, viewerSize.height * imageRatio);
  const imageHeight = imageWidth / imageRatio;
  const frameSize = useRef({ width: 0, height: 0, imageWidth: 0, imageHeight: 0 });
  const [scale] = useState(() => new Animated.Value(1));
  const [translateX] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(0));
  const scaleValue = useRef(1);
  const translation = useRef({ x: 0, y: 0 });
  const initialDistance = useRef(0);
  const initialScale = useRef(1);
  const initialTranslation = useRef({ x: 0, y: 0 });
  const dragOrigin = useRef({ x: 0, y: 0 });
  const previousTouchCount = useRef(0);

  useEffect(() => {
    frameSize.current = { width: viewerSize.width, height: viewerSize.height, imageWidth, imageHeight };
  }, [imageHeight, imageWidth, viewerSize.height, viewerSize.width]);

  const setZoom = useCallback((value: number) => {
    const next = Math.max(1, Math.min(4, value));
    scaleValue.current = next;
    scale.setValue(next);
    if (next === 1) {
      translation.current = { x: 0, y: 0 };
      translateX.setValue(0);
      translateY.setValue(0);
    }
  }, [scale, translateX, translateY]);

  const reset = () => setZoom(1);
  const closeViewer = () => {
    reset();
    setExpanded(false);
  };
  const [panHandlers, setPanHandlers] = useState<ReturnType<typeof PanResponder.create>["panHandlers"] | null>(null);

  useEffect(() => {
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: (event) => event.nativeEvent.touches.length > 1 || scaleValue.current > 1,
      onMoveShouldSetPanResponder: (event) => event.nativeEvent.touches.length > 1 || scaleValue.current > 1,
      onPanResponderGrant: (event) => {
        const touches = event.nativeEvent.touches;
        const firstTouch = touches[0] ?? { pageX: event.nativeEvent.pageX, pageY: event.nativeEvent.pageY };
        initialDistance.current = touches.length > 1
          ? Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY)
          : 0;
        initialScale.current = scaleValue.current;
        initialTranslation.current = { ...translation.current };
        previousTouchCount.current = touches.length;
        dragOrigin.current = { x: firstTouch.pageX, y: firstTouch.pageY };
      },
      onPanResponderMove: (event) => {
        const touches = event.nativeEvent.touches;
        if (touches.length > 1) {
          const distance = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
          if (initialDistance.current === 0) {
            initialDistance.current = distance;
            initialScale.current = scaleValue.current;
          } else {
            setZoom(initialScale.current * distance / initialDistance.current);
          }
          previousTouchCount.current = touches.length;
          return;
        }

        const currentPoint = touches[0] ?? { pageX: event.nativeEvent.pageX, pageY: event.nativeEvent.pageY };
        if (previousTouchCount.current > 1) {
          initialTranslation.current = { ...translation.current };
          dragOrigin.current = { x: currentPoint.pageX, y: currentPoint.pageY };
        }
        previousTouchCount.current = touches.length;
        if (scaleValue.current <= 1) return;
        const maxX = Math.max(0, (frameSize.current.imageWidth * scaleValue.current - frameSize.current.width) / 2);
        const maxY = Math.max(0, (frameSize.current.imageHeight * scaleValue.current - frameSize.current.height) / 2);
        const x = Math.max(-maxX, Math.min(maxX, initialTranslation.current.x + currentPoint.pageX - dragOrigin.current.x));
        const y = Math.max(-maxY, Math.min(maxY, initialTranslation.current.y + currentPoint.pageY - dragOrigin.current.y));
        translation.current = { x, y };
        translateX.setValue(x);
        translateY.setValue(y);
      },
    });
    setPanHandlers(responder.panHandlers);
  }, [setZoom, translateX, translateY]);

  return (
    <View style={styles.interactiveMap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}. Toque para ampliar.`}
        onPress={() => {
          reset();
          setExpanded(true);
        }}
        style={[styles.mapThumbnail, { width: frameWidth, height: thumbnailHeight }]}
      >
        <Image
          source={{ uri }}
          style={styles.mapThumbnailImage}
          resizeMode="contain"
          accessibilityLabel={label}
          onLoad={({ nativeEvent }) => {
            const source = nativeEvent.source;
            if (
              source &&
              typeof source.width === "number" &&
              Number.isFinite(source.width) &&
              source.width > 0 &&
              typeof source.height === "number" &&
              Number.isFinite(source.height) &&
              source.height > 0
            ) {
              setImageRatio(source.width / source.height);
            }
          }}
        />
        <View pointerEvents="none" style={styles.expandBadge}>
          <Ionicons name="expand-outline" size={15} color="#fff" />
          <Text style={styles.expandBadgeText}>Ampliar</Text>
        </View>
      </Pressable>
      <Modal
        visible={expanded}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent
        onRequestClose={closeViewer}
      >
        <SafeAreaView style={styles.fullscreenViewer} edges={["top", "right", "bottom", "left"]}>
          {expanded && <StatusBar style="light" />}
          <View style={styles.fullscreenHeader}>
            <Text numberOfLines={1} style={styles.fullscreenTitle}>{label}</Text>
            <View style={styles.fullscreenActions}>
              <Pressable accessibilityRole="button" accessibilityLabel="Restaurar enquadramento inicial" onPress={reset} style={styles.fullscreenActionButton}>
                <Ionicons name="scan-outline" size={20} color="#fff" />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Fechar visualização ampliada" onPress={closeViewer} style={styles.fullscreenActionButton}>
                <Ionicons name="close" size={24} color="#fff" />
              </Pressable>
            </View>
          </View>
          <View
            {...(panHandlers ?? {})}
            onLayout={({ nativeEvent }) => setViewerSize({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })}
            style={styles.fullscreenMapStage}
          >
            {viewerSize.width > 0 && (
              <Animated.Image
                source={{ uri }}
                onLoad={({ nativeEvent }) => {
                  const source = nativeEvent.source;
                  if (
                    source &&
                    typeof source.width === "number" &&
                    Number.isFinite(source.width) &&
                    source.width > 0 &&
                    typeof source.height === "number" &&
                    Number.isFinite(source.height) &&
                    source.height > 0
                  ) {
                    setImageRatio(source.width / source.height);
                  }
                }}
                style={{
                  width: imageWidth,
                  height: imageHeight,
                  transform: [{ translateX }, { translateY }, { scale }],
                }}
                resizeMode="contain"
                accessibilityLabel={label}
              />
            )}
          </View>
          <Text style={styles.fullscreenHint}>Pinça para ampliar e arraste com um dedo para mover o mapa.</Text>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

function isCloudinaryImage(value?: string | null) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch { return false; }
}

const styles = StyleSheet.create({
  filterLabel: { color: "#566176", fontSize: 12, fontWeight: "800" },
  optionRow: { flexDirection: "row", gap: 8, paddingVertical: 3 },
  locationButton: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 13, borderWidth: 1, borderColor: "#dfe4ea", borderRadius: 22, backgroundColor: "#fff" },
  locationActive: { borderColor: "#111a2e", backgroundColor: "#111a2e" },
  locationText: { color: "#344057", fontSize: 12, fontWeight: "700" },
  locationTextActive: { color: "#fff" },
  noFloor: { alignSelf: "center", color: "#788398", fontSize: 12 },
  card: { gap: 10 },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  riskIcon: { width: 35, height: 35, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: "#fff0f1" },
  type: { color: "#3e4a60", fontSize: 11, fontWeight: "800" },
  floor: { marginLeft: "auto", color: "#8993a3", fontSize: 10 },
  name: { color: "#111a2e", fontSize: 15, fontWeight: "800" },
  orientation: { color: "#58647a", fontSize: 13, lineHeight: 19 },
  imageFrame: { width: "100%", minHeight: 150, overflow: "hidden", alignItems: "center", justifyContent: "center", marginTop: 2, borderWidth: 1, borderColor: "#e4e8ee", borderRadius: 10, backgroundColor: "#f5f7f9", padding: 8 },
  interactiveMap: { width: "100%", alignItems: "center" },
  mapThumbnail: { position: "relative", overflow: "hidden", alignItems: "center", justifyContent: "center", borderRadius: 7, backgroundColor: "#f8fafc" },
  mapThumbnailImage: { width: "100%", height: "100%" },
  expandBadge: { position: "absolute", right: 8, bottom: 8, flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 6, paddingHorizontal: 9, borderRadius: 16, backgroundColor: "rgba(17, 26, 46, 0.82)" },
  expandBadgeText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  fullscreenViewer: { flex: 1, backgroundColor: "#111a2e" },
  fullscreenHeader: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  fullscreenTitle: { flex: 1, color: "#fff", fontSize: 14, fontWeight: "700" },
  fullscreenActions: { flexDirection: "row", gap: 8 },
  fullscreenActionButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20, backgroundColor: "rgba(255,255,255,0.14)" },
  fullscreenMapStage: { flex: 1, width: "100%", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  fullscreenHint: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, color: "#cbd5e1", fontSize: 12, textAlign: "center" },
  imageEmpty: { alignItems: "center", gap: 8 },
  imageEmptyText: { color: "#8a94a4", fontSize: 11 },
});