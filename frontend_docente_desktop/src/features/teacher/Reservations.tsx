import { useEffect, useState } from "react";
import { Icon } from "../../components/icons/Icon";
import { PageTitle } from "../../components/ui/PageTitle";
import { RefreshButton } from "../../components/ui/RefreshButton";
import { api } from "../../services/api";
import { calculateWeeklyUsage, formatUsage, WEEKLY_LIMIT } from "./reservationUsage";

type Horario = { hora_inicio: string; hora_fim: string };
type SalaHorario = {
  id_sala_horario: number;
  dia_semana: number;
  ativo: boolean;
  horario: Horario;
};
type SalaAPI = {
  id_sala: number;
  nome: string;
  capacidade: number;
  foto: string | null;
  predio?: { nome?: string };
  horarios_disponiveis?: SalaHorario[];
};
type TurmaAPI = { id_turma: number; nome: string; curso: string };
type EquipamentoAPI = {
  id_equipamento: number;
  nome: string;
  nif: string;
  sala_equipamento?: Array<{ id_sala: number; quantidade: number }>;
};
type EquipamentoDaSala = {
  id_equipamento: number;
  nome: string;
  nif: string;
  quantidade: number;
};
type RoomEquipmentState =
  | { roomId: number; status: "loading" }
  | { roomId: number; status: "loaded"; items: EquipamentoDaSala[] }
  | { roomId: number; status: "error"; message: string };
type ReservaUsage = {
  status?: string;
  reserva_horario?: Array<{ dt_reserva?: string }>;
};

const DIAS_SEMANA_NOME: Record<number, string> = {
  0: "Domingo", 1: "Segunda-feira", 2: "Terça-feira", 3: "Quarta-feira",
  4: "Quinta-feira", 5: "Sexta-feira", 6: "Sábado", 7: "Domingo",
};

function errorMessage(error: unknown, fallback = "Não foi possível concluir a operação."): string {
  const message = (error as { response?: { data?: { message?: string } } }).response?.data?.message;
  return message || (error instanceof Error ? error.message : fallback);
}

function normalizeWeekday(day: number): number | null {
  if (day === 7) return 0;
  return Number.isInteger(day) && day >= 0 && day <= 6 ? day : null;
}

// This only anchors the native input's weekly step and does not define available reservation dates.
function getWeekdayStepAnchor(day: number): string | null {
  const weekday = normalizeWeekday(day);
  if (weekday === null) return null;

  const anchor = new Date(0);
  anchor.setUTCFullYear(1, 0, 1);
  anchor.setUTCDate(anchor.getUTCDate() + ((weekday - anchor.getUTCDay() + 7) % 7));
  return anchor.toISOString().slice(0, 10);
}

function dateMatchesWeekday(value: string, day: number): boolean {
  const weekday = normalizeWeekday(day);
  if (!value || weekday === null) return false;

  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime())
    && date.toISOString().slice(0, 10) === value
    && date.getUTCDay() === weekday;
}

function Reservations({
  go,
  notify,
}: {
  go: (n: number) => void;
  notify: (message: string, kind?: "success" | "error" | "warning" | "info") => void;
}) {
  const [salas, setSalas] = useState<SalaAPI[]>([]);
  const [turmas, setTurmas] = useState<TurmaAPI[]>([]);
  const [selectedTurmaId, setSelectedTurmaId] = useState<number | null>(null);
  const [usageReservations, setUsageReservations] = useState<ReservaUsage[]>([]);
  const [detailsRoom, setDetailsRoom] = useState<SalaAPI | null>(null);
  const [roomEquipmentState, setRoomEquipmentState] = useState<RoomEquipmentState | null>(null);
  const [selection, setSelection] = useState<{ sala: SalaAPI; slot: SalaHorario } | null>(null);
  const [selectedDate, setSelectedDate] = useState("");
  const [justificativa, setJustificativa] = useState("");
  const [conflictWarning, setConflictWarning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchRoom, setSearchRoom] = useState("");
  const [filterBuilding, setFilterBuilding] = useState("");
  const [minimumCapacity, setMinimumCapacity] = useState("");
  const [filterDay, setFilterDay] = useState("");

  const loadData = async (manual = false) => {
    if (manual) setRefreshing(true);
    else setLoadingData(true);
    try {
      const [roomResponse, classResponse, reservationResponse] = await Promise.all([
        api.get<SalaAPI[]>("/salas"),
        api.get<TurmaAPI[]>("/turmas"),
        api.get<ReservaUsage[]>("/reservas/minhas-reservas"),
      ]);
      const rooms = Array.isArray(roomResponse.data) ? roomResponse.data : [];
      const classes = Array.isArray(classResponse.data) ? classResponse.data : [];
      const reservations = Array.isArray(reservationResponse.data) ? reservationResponse.data : [];
      setSalas(rooms);
      setTurmas(classes);
      setSelectedTurmaId((current) =>
        current !== null && classes.some((item) => item.id_turma === current)
          ? current
          : classes[0]?.id_turma ?? null
      );
      setUsageReservations(reservations);
      if (manual) notify("Agenda e utilização semanal atualizadas.", "success");
    } catch (error: unknown) {
      console.error("Erro ao carregar a agenda:", error);
      notify(errorMessage(error), "error");
    } finally {
      if (manual) setRefreshing(false);
      else setLoadingData(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    if (!detailsRoom) return;

    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousBodyOverflow;
    };
  }, [detailsRoom]);

  useEffect(() => {
    if (!detailsRoom) return;

    const roomId = detailsRoom.id_sala;
    let cancelled = false;

    void api.get<EquipamentoAPI[]>("/equipamentos")
      .then(({ data }) => {
        if (cancelled) return;
        if (!Array.isArray(data)) {
          throw new Error("A API retornou uma resposta inválida para os equipamentos.");
        }

        const items = data.flatMap((equipment) => {
          const roomLink = equipment.sala_equipamento?.find((link) => link.id_sala === roomId);
          return roomLink
            ? [{
                id_equipamento: equipment.id_equipamento,
                nome: equipment.nome,
                nif: equipment.nif,
                quantidade: roomLink.quantidade,
              }]
            : [];
        });

        setRoomEquipmentState((current) =>
          current?.roomId === roomId
            ? { roomId, status: "loaded", items }
            : current
        );
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error("Erro ao carregar equipamentos da sala:", error);
        setRoomEquipmentState((current) =>
          current?.roomId === roomId
            ? {
                roomId,
                status: "error",
                message: errorMessage(error, "Não foi possível carregar os equipamentos desta sala."),
              }
            : current
        );
      });

    return () => {
      cancelled = true;
    };
  }, [detailsRoom]);

  const weeklyUsage = calculateWeeklyUsage(usageReservations, selectedDate || new Date());

  const openModal = (sala: SalaAPI) => {
    setDetailsRoom(sala);
    setRoomEquipmentState({ roomId: sala.id_sala, status: "loading" });
    setSelection(null);
    setSelectedDate("");
    setJustificativa("");
    setConflictWarning(false);
  };

  const selectSlot = (slot: SalaHorario) => {
    if (!detailsRoom) return;
    setSelection({ sala: detailsRoom, slot });
    setSelectedDate("");
    setJustificativa("");
    setConflictWarning(false);
  };

  const closeModal = () => {
    setDetailsRoom(null);
    setRoomEquipmentState(null);
    setSelection(null);
    setSelectedDate("");
    setJustificativa("");
    setConflictWarning(false);
  };

  const validateSelection = () => {
    if (!selection || !selectedDate) {
      notify("Selecione um horário e uma data para realizar a reserva.", "warning");
      return false;
    }
    if (selectedTurmaId === null) {
      notify("Seu perfil não possui uma turma vinculada para solicitar a reserva.", "warning");
      return false;
    }
    if (!dateMatchesWeekday(selectedDate, selection.slot.dia_semana)) {
      const dayName = DIAS_SEMANA_NOME[selection.slot.dia_semana] ?? "dia disponível";
      notify(`A data selecionada não é uma ${dayName}. Escolha uma data correspondente.`, "warning");
      return false;
    }
    return true;
  };

  const submitReservation = async () => {
    if (!validateSelection() || !selection) return;
    setLoading(true);
    try {
      await api.post("/reservas", {
        id_sala: selection.sala.id_sala,
        id_turma: selectedTurmaId,
        horarios: [{ id_sala_horario: selection.slot.id_sala_horario, dt_reserva: selectedDate }],
      });
      notify("Solicitação de reserva enviada com sucesso!", "success");
      closeModal();
      go(1);
    } catch (error) {
      const message = errorMessage(error);
      const status = (error as { response?: { status?: number } }).response?.status;
      if (status === 409 && message.toLowerCase().includes("reserva confirmada")) {
        setConflictWarning(true);
      } else {
        notify(message, "error");
      }
    } finally {
      setLoading(false);
    }
  };

  const submitEmergency = async () => {
    if (!validateSelection() || !selection) return;
    if (justificativa.trim().length < 10) {
      notify("Informe uma justificativa de urgência com pelo menos 10 caracteres.", "warning");
      return;
    }
    setLoading(true);
    try {
      await api.post("/reservas/urgencia", {
        id_sala: selection.sala.id_sala,
        id_turma: selectedTurmaId,
        justificativa_urgencia: justificativa.trim(),
        horarios: [{ id_sala_horario: selection.slot.id_sala_horario, dt_reserva: selectedDate }],
      });
      notify("Solicitação de reserva de emergência enviada com sucesso! Aguardando aprovação.", "success");
      closeModal();
      go(1);
    } catch (error) {
      notify(errorMessage(error), "error");
    } finally {
      setLoading(false);
    }
  };

  const remaining = Math.max(0, WEEKLY_LIMIT - weeklyUsage);
  const predios = [...new Set(salas.map((sala) => sala.predio?.nome).filter((nome): nome is string => Boolean(nome)))].sort();
  const salasFiltradas = salas.filter((sala) => {
    const termo = searchRoom.trim().toLocaleLowerCase("pt-BR");
    const correspondeBusca = !termo || sala.nome.toLocaleLowerCase("pt-BR").includes(termo);
    const correspondePredio = !filterBuilding || sala.predio?.nome === filterBuilding;
    const correspondeCapacidade = !minimumCapacity || sala.capacidade >= Number(minimumCapacity);
    const correspondeDia = !filterDay || (sala.horarios_disponiveis ?? []).some(
      (slot) => slot.ativo && slot.dia_semana === Number(filterDay)
    );
    return correspondeBusca && correspondePredio && correspondeCapacidade && correspondeDia;
  });
  const equipamentosDaSala = roomEquipmentState?.roomId === detailsRoom?.id_sala
    ? roomEquipmentState
    : null;
  const horariosDaSala = (detailsRoom?.horarios_disponiveis ?? []).filter((slot) => slot.ativo);
  const dateStepAnchor = selection ? getWeekdayStepAnchor(selection.slot.dia_semana) : null;

  return (
    <>
      <PageTitle
        eyebrow="AGENDA DE ESPAÇOS"
        title="Reserva de salas"
        text="Solicitações regulares exigem 48h de antecedência e respeitam o limite de 10h semanais."
        action={
          <div className="reservation-actions">
            <button type="button" className={`secondary-btn reservation-filter-button${filtersOpen ? " active" : ""}`} onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen}>
              <Icon name="filter" size={16} /> Filtros
            </button>
            <RefreshButton label="agenda" refreshing={refreshing} onRefresh={() => void loadData(true)} />
          </div>
        }
      />

      {filtersOpen && (
        <section className="panel reservation-filters" aria-label="Filtros de salas">
          <label>
            Buscar sala
            <input value={searchRoom} onChange={(event) => setSearchRoom(event.target.value)} placeholder="Nome da sala" />
          </label>
          <label>
            Bloco
            <select value={filterBuilding} onChange={(event) => setFilterBuilding(event.target.value)}>
              <option value="">Todos</option>
              {predios.map((predio) => <option key={predio} value={predio}>{predio}</option>)}
            </select>
          </label>
          <label>
            Capacidade mínima
            <input type="number" min="1" value={minimumCapacity} onChange={(event) => setMinimumCapacity(event.target.value)} placeholder="Qualquer capacidade" />
          </label>
          <label>
            Dia disponível
            <select value={filterDay} onChange={(event) => setFilterDay(event.target.value)}>
              <option value="">Todos</option>
              {Object.entries(DIAS_SEMANA_NOME).filter(([dia]) => Number(dia) >= 1 && Number(dia) <= 6).map(([dia, nome]) => (
                <option key={dia} value={dia}>{nome}</option>
              ))}
            </select>
          </label>
          <button type="button" className="secondary-btn" onClick={() => {
            setSearchRoom("");
            setFilterBuilding("");
            setMinimumCapacity("");
            setFilterDay("");
          }}>Limpar filtros</button>
        </section>
      )}

      {turmas.length > 1 && (
        <label className="reservation-class-picker">
          Turma da reserva
          <select value={selectedTurmaId ?? ""} onChange={(event) => setSelectedTurmaId(Number(event.target.value))}>
            {turmas.map((turma) => <option key={turma.id_turma} value={turma.id_turma}>{turma.nome}</option>)}
          </select>
        </label>
      )}

      <div className="quota">
        <div>
          <span>Uso semanal</span>
          <b>{formatUsage(weeklyUsage)} de {formatUsage(WEEKLY_LIMIT)}</b>
        </div>
        <div><i style={{ width: `${Math.min(weeklyUsage / WEEKLY_LIMIT * 100, 100)}%` }} /></div>
        <p>Restam {formatUsage(remaining)} na semana selecionada.</p>
      </div>

      {loadingData ? (
        <p className="panel" style={{ padding: 20 }}>Carregando salas, turmas e utilização semanal...</p>
      ) : salas.length === 0 ? (
        <p className="panel" style={{ padding: 20 }}>Nenhuma sala disponível foi retornada pela API.</p>
      ) : salasFiltradas.length === 0 ? (
        <p className="panel" style={{ padding: 20 }}>Nenhuma sala corresponde aos filtros atuais.</p>
      ) : (
        <div className="rooms-feed">
          {salasFiltradas.map((sala) => (
            <button
              type="button"
              key={sala.id_sala}
              className="panel room-card"
              onClick={() => openModal(sala)}
              aria-label={`Detalhes da sala ${sala.nome}, capacidade ${sala.capacidade}, bloco ${sala.predio?.nome || "não informado"}`}
            >
              {sala.foto ? <img className="room-card-image" src={sala.foto} alt="" /> : <span className="room-card-image room-card-image-placeholder"><Icon name="building" size={28} /></span>}
              <span className="room-card-info">
                <strong>{sala.nome}</strong>
                <span>{sala.capacidade} lugares</span>
                <span>{sala.predio?.nome || "Bloco não informado"}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {detailsRoom && (
        <div className="modal-overlay room-modal-overlay" onClick={closeModal}>
          <div className="modal room-modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="modal-close" onClick={closeModal} aria-label="Fechar">×</button>
            {detailsRoom.foto ? (
              <div className="room-image"><img src={detailsRoom.foto} alt={detailsRoom.nome} /></div>
            ) : null}
            <div className="room-info">
              <h2>{detailsRoom.nome}</h2>
              <dl>
                <div><dt>IDENTIFICAÇÃO</dt><dd>#{detailsRoom.id_sala}</dd></div>
                <div><dt>PRÉDIO</dt><dd>{detailsRoom.predio?.nome || "Não informado"}</dd></div>
                <div><dt>CAPACIDADE</dt><dd>{detailsRoom.capacidade} lugares</dd></div>
              </dl>
              <section className="room-detail-section">
                <h3>Dias e horários disponíveis</h3>
                {horariosDaSala.length ? (
                  <div className="room-slots">
                    {horariosDaSala.map((slot) => (
                      <button type="button" key={slot.id_sala_horario} className={selection?.slot.id_sala_horario === slot.id_sala_horario ? "selected" : ""} onClick={() => selectSlot(slot)}>
                        <Icon name="clock" size={15} />
                        <span><strong>{DIAS_SEMANA_NOME[slot.dia_semana]}</strong>: {slot.horario.hora_inicio}–{slot.horario.hora_fim}</span>
                      </button>
                    ))}
                  </div>
                ) : <p>Não há dias ou horários disponíveis cadastrados para esta sala.</p>}
              </section>
              <section className="room-detail-section">
                <h3>Equipamentos</h3>
                {!equipamentosDaSala || equipamentosDaSala.status === "loading" ? (
                  <p role="status">Carregando equipamentos da sala...</p>
                ) : equipamentosDaSala.status === "error" ? (
                  <p role="alert">{equipamentosDaSala.message}</p>
                ) : equipamentosDaSala.items.length === 0 ? (
                  <p>Nenhum equipamento vinculado a esta sala.</p>
                ) : (
                  <ul className="room-equipment-list">
                    {equipamentosDaSala.items.map((equipment) => (
                      <li key={equipment.id_equipamento}>
                        <div>
                          <strong>{equipment.nome}</strong>
                          <span>ID #{equipment.id_equipamento} · Código: {equipment.nif}</span>
                        </div>
                        <span className="room-equipment-quantity">Qtd. {equipment.quantidade}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {selection && (
                <>
                  {dateStepAnchor ? (
                    <div className="reservation-date">
                      <label htmlFor="reservation-date">
                        ESCOLHA A DATA DA RESERVA ({DIAS_SEMANA_NOME[selection.slot.dia_semana]})
                      </label>
                      <input
                        id="reservation-date"
                        type="date"
                        min={dateStepAnchor}
                        step={7}
                        value={selectedDate}
                        aria-describedby="reservation-date-hint"
                        onChange={(event) => {
                          const dateValue = event.target.value;
                          if (dateValue && !dateMatchesWeekday(dateValue, selection.slot.dia_semana)) {
                            setSelectedDate("");
                          } else {
                            setSelectedDate(dateValue);
                          }
                          setConflictWarning(false);
                        }}
                      />
                      <small id="reservation-date-hint" className="reservation-date-hint">
                        Somente datas de {DIAS_SEMANA_NOME[selection.slot.dia_semana]} são permitidas.
                      </small>
                    </div>
                  ) : (
                    <p className="reservation-date-unavailable" role="status">
                      Não há datas disponíveis para o dia selecionado.
                    </p>
                  )}
                  {turmas.length > 1 && (
                    <div className="reservation-date">
                      <label htmlFor="reservation-class">TURMA</label>
                      <select id="reservation-class" value={selectedTurmaId ?? ""} onChange={(event) => setSelectedTurmaId(Number(event.target.value))}>
                        {turmas.map((turma) => <option key={turma.id_turma} value={turma.id_turma}>{turma.nome}</option>)}
                      </select>
                    </div>
                  )}
                </>
              )}
              {conflictWarning && (
                <div className="reservation-conflict">
                  <p>Existe uma reserva confirmada para esta data e horário. Você pode solicitar uma reserva de emergência.</p>
                  <label htmlFor="emergency-reason">Justificativa (mínimo 10 caracteres)</label>
                  <input id="emergency-reason" maxLength={255} value={justificativa} onChange={(event) => setJustificativa(event.target.value)} />
                </div>
              )}
            </div>
            <div className="modal-actions">
              <button className="secondary-btn" type="button" onClick={closeModal} disabled={loading}>Cancelar</button>
              {!selection ? (
                <span className="room-select-hint">Selecione um horário para continuar.</span>
              ) : conflictWarning ? (
                <button className="primary-btn" type="button" onClick={submitEmergency} disabled={loading || !dateMatchesWeekday(selectedDate, selection.slot.dia_semana) || justificativa.trim().length < 10}>
                  {loading ? "Enviando..." : "Solicitar emergência"}
                </button>
              ) : (
                <button className="primary-btn" type="button" onClick={submitReservation} disabled={loading || !dateMatchesWeekday(selectedDate, selection.slot.dia_semana)}>
                  {loading ? "Enviando..." : "Solicitar reserva"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default Reservations;
