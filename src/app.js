import {
  HAND_TYPES,
  RANKS,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MIN_CARDS,
  MAX_CARDS,
} from "./gameLogic.js";

const app = document.getElementById("app");
const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`);

const inputBase =
  "flex h-11 w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-600";
const btnPrimary =
  "rounded-xl bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200 disabled:opacity-50";
const btnOutline =
  "rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-100 transition hover:bg-zinc-800 disabled:opacity-50";
const btnDanger =
  "rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50";
const panel = "rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4 shadow-xl shadow-black/20";

const REVEAL_DURATION_MS = 15000;

const state = {
  connected: false,
  name: "",
  joinCode: "",
  lobby: null,
  error: "",
  claimDraft: { type: "high", ranks: ["", "", "", ""], visibleKickers: 0 },
  handVisible: false,
  revealVisible: true,
  revealKey: "",
  revealTimerId: null,
};

const MAIN_FIELD_COUNTS = {
  high: 1,
  pair: 1,
  twoPair: 2,
  trips: 1,
  fullHouse: 2,
  quads: 1,
};

function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function send(payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function normalizeRankInput(value) {
  const v = String(value ?? "").trim().toUpperCase();
  if (!v) return "";
  if (v === "T") return "10";
  return RANKS.includes(v) ? v : "";
}

function formatClaim(claim) {
  if (!claim) return "";
  if (claim.type === "high") return claim.main[0];
  if (claim.type === "pair") return `Pair of ${claim.main[0]}${claim.kickers.length ? ` + ${claim.kickers.join(", ")}` : ""}`;
  if (claim.type === "twoPair") return `Two pair ${claim.main[0]} & ${claim.main[1]}${claim.kickers[0] ? ` + ${claim.kickers[0]}` : ""}`;
  if (claim.type === "trips") return `Trips ${claim.main[0]}${claim.kickers.length ? ` + ${claim.kickers.join(", ")}` : ""}`;
  if (claim.type === "fullHouse") return `Full house ${claim.main[0]} over ${claim.main[1]}`;
  return `Quads ${claim.main[0]}${claim.kickers[0] ? ` + ${claim.kickers[0]}` : ""}`;
}

function claimCard(rank, count, compact = false) {
  const width = compact ? 36 : 44;
  const height = compact ? 50 : 60;
  const font = compact ? 14 : 16;

  return Array.from({ length: count }, (_, i) => `
    <div style="
      width:${width}px;
      height:${height}px;
      margin-left:${i === 0 ? 0 : -8}px;
      border-radius:10px;
      border:1px solid #52525b;
      background:#18181b;
      display:flex;
      align-items:center;
      justify-content:center;
      color:#f4f4f5;
      font-weight:800;
      font-size:${font}px;
      box-shadow:0 8px 18px rgba(0,0,0,0.35)
    ">${escapeHtml(rank)}</div>
  `).join("");
}

function renderLastClaim(claim) {
  if (!claim) {
    return `
      <div class="${panel}">
        <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">Last claim</div>
        <div class="mt-3 text-sm text-zinc-500">No claim yet.</div>
      </div>
    `;
  }

  const groups = [];

  if (claim.type === "high") {
    groups.push({ rank: claim.main[0], count: 1 });
  } else if (claim.type === "pair") {
    groups.push({ rank: claim.main[0], count: 2 });
  } else if (claim.type === "twoPair") {
    groups.push({ rank: claim.main[0], count: 2 });
    groups.push({ rank: claim.main[1], count: 2 });
  } else if (claim.type === "trips") {
    groups.push({ rank: claim.main[0], count: 3 });
  } else if (claim.type === "fullHouse") {
    groups.push({ rank: claim.main[0], count: 3 });
    groups.push({ rank: claim.main[1], count: 2 });
  } else if (claim.type === "quads") {
    groups.push({ rank: claim.main[0], count: 4 });
  }

  for (const kicker of claim.kickers || []) {
    groups.push({ rank: kicker, count: 1 });
  }

  return `
    <div class="${panel}">
      <div class="flex items-center justify-between gap-2">
        <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">Last claim</div>
        <div class="text-xs text-zinc-400">${escapeHtml(formatClaim(claim))}</div>
      </div>
      <div class="mt-4 flex flex-wrap items-end gap-3">
        ${groups.map((group) => `<div class="flex items-end">${claimCard(group.rank, group.count, false)}</div>`).join("")}
      </div>
    </div>
  `;
}

function renderRealCard(card, hidden = false, small = false) {
  const h = small ? 62 : 72;
  const w = small ? 46 : 52;

  if (hidden || !card) {
    return `
      <div class="rounded-xl border border-zinc-700 bg-gradient-to-br from-zinc-800 to-zinc-900 shadow-lg shadow-black/30"
           style="height:${h}px;width:${w}px"></div>
    `;
  }

  const isRed = card.suit === "♥" || card.suit === "♦";

  return `
    <div class="flex flex-col justify-between rounded-xl border border-zinc-700 bg-zinc-50 px-2 py-1 shadow-lg shadow-black/30"
         style="height:${h}px;width:${w}px">
      <div class="text-[10px] font-bold leading-none ${isRed ? "text-red-500" : "text-zinc-900"}">
        ${escapeHtml(card.rank)}<br/>${escapeHtml(card.suit)}
      </div>
      <div class="text-center text-base font-black leading-none ${isRed ? "text-red-500" : "text-zinc-900"}">
        ${escapeHtml(card.rank)}
      </div>
      <div class="rotate-180 self-end text-[10px] font-bold leading-none ${isRed ? "text-red-500" : "text-zinc-900"}">
        ${escapeHtml(card.rank)}<br/>${escapeHtml(card.suit)}
      </div>
    </div>
  `;
}

function getClaimRelevantRanks(claim) {
  if (!claim) return [];
  return [...(claim.main || []), ...(claim.kickers || [])].filter(Boolean);
}

function getRelevantRevealCards(cards, claim) {
  const relevantRanks = getClaimRelevantRanks(claim);
  if (!relevantRanks.length) return [];
  return (cards || []).filter((card) => relevantRanks.includes(card.rank));
}

function getRevealTone(lobby) {
  if (!lobby?.reveal || !lobby.you) return "neutral";
  const mySeat = lobby.you.seat;
  if (lobby.reveal.loserSeat === mySeat) return "lost";
  if (lobby.reveal.callerSeat === mySeat && lobby.reveal.loserSeat !== mySeat) return "won";
  if (lobby.reveal.claimantSeat === mySeat && lobby.reveal.loserSeat !== mySeat) return "won";
  return "neutral";
}

function getRevealKey(lobby) {
  if (!lobby?.reveal?.claim) return "";
  return [
    lobby.roundNumber,
    lobby.reveal.callerSeat,
    lobby.reveal.claimantSeat,
    lobby.reveal.loserSeat,
    lobby.reveal.claim.type,
    (lobby.reveal.claim.main || []).join("-"),
    (lobby.reveal.claim.kickers || []).join("-"),
  ].join("|");
}

function syncRevealTimer(lobby) {
  const nextKey = getRevealKey(lobby);

  if (!nextKey) {
    state.revealVisible = false;
    state.revealKey = "";
    if (state.revealTimerId) {
      clearTimeout(state.revealTimerId);
      state.revealTimerId = null;
    }
    return;
  }

  if (nextKey !== state.revealKey) {
    state.revealKey = nextKey;
    state.revealVisible = true;

    if (state.revealTimerId) {
      clearTimeout(state.revealTimerId);
    }

    state.revealTimerId = window.setTimeout(() => {
      state.revealVisible = false;
      state.revealTimerId = null;
      render();
    }, REVEAL_DURATION_MS);
  }
}

function closeRevealNow() {
  state.revealVisible = false;
  if (state.revealTimerId) {
    clearTimeout(state.revealTimerId);
    state.revealTimerId = null;
  }
}

function renderHome() {
  return `
    <div class="min-h-screen bg-zinc-950 p-6 text-zinc-100">
      <div class="mx-auto max-w-4xl">
        <div class="rounded-3xl border border-zinc-800 bg-zinc-900/80 p-8 shadow-2xl shadow-black/30">
          <div class="grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
            <div class="space-y-4">
              <div class="text-xs font-semibold uppercase tracking-[0.35em] text-zinc-500">LAN game</div>
              <h1 class="text-4xl font-black tracking-tight text-zinc-50 md:text-5xl">Zlatan Table</h1>
            </div>

            <div class="space-y-4 rounded-3xl border border-zinc-800 bg-zinc-950/70 p-6">
              <div>
                <label class="mb-2 block text-xs font-medium uppercase tracking-[0.25em] text-zinc-500">Your name</label>
                <input id="playerName" class="${inputBase}" maxlength="20" placeholder="Enter your name" value="${escapeHtml(state.name)}" />
              </div>

              <button id="createLobby" class="${btnPrimary} w-full">Create lobby</button>

              <div class="flex items-center gap-3 py-1">
                <div class="h-px flex-1 bg-zinc-800"></div>
                <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">or</div>
                <div class="h-px flex-1 bg-zinc-800"></div>
              </div>

              <div class="space-y-3">
                <label class="block text-xs font-medium uppercase tracking-[0.25em] text-zinc-500">Lobby code</label>
                <input id="joinCode" class="${inputBase}" maxlength="4" placeholder="4-digit code" value="${escapeHtml(state.joinCode)}" />
                <button id="joinLobby" class="${btnOutline} w-full">Join lobby</button>
              </div>

              ${state.error ? `<div class="rounded-2xl border border-red-900 bg-red-950/30 p-3 text-sm text-red-200">${escapeHtml(state.error)}</div>` : ""}
              <div class="text-xs text-zinc-500">${state.connected ? "Connected." : "Connecting..."}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildRankInputs() {
  const typeDef = HAND_TYPES.find((t) => t.value === state.claimDraft.type) || HAND_TYPES[0];
  const mainCount = MAIN_FIELD_COUNTS[state.claimDraft.type] ?? 1;
  const totalKickers = typeDef.fields.length - mainCount;
  const shownKickers = Math.min(state.claimDraft.visibleKickers || 0, totalKickers);
  const visibleFieldCount = mainCount + shownKickers;

  const rankInputs = typeDef.fields
    .slice(0, visibleFieldCount)
    .map((label, index) => `
      <label class="flex min-w-0 flex-col gap-1">
        <span class="text-xs font-medium text-zinc-500">${escapeHtml(label)}</span>
        <input
          data-rank-index="${index}"
          class="${inputBase}"
          maxlength="2"
          value="${escapeHtml(state.claimDraft.ranks[index] || "")}"
          placeholder="${escapeHtml(label)}"
        />
      </label>
    `)
    .join("");

  return { rankInputs, shownKickers, totalKickers };
}

function renderPlayerHandBlock(player, isYou) {
  if (isYou) {
    return `
      <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3">
        <div class="mb-2 flex items-center justify-between gap-2">
          <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">Your hand</div>
          <button id="toggleHand" class="${btnOutline}">${state.handVisible ? "Hide" : "Show"}</button>
        </div>
        <div class="flex min-h-[76px] flex-wrap gap-2">
          ${(player.hand || []).map((card) => renderRealCard(card, !state.handVisible, true)).join("") || `<div class="text-sm text-zinc-500">No cards</div>`}
        </div>
      </div>
    `;
  }

  return `
    <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3">
      <div class="mb-2 text-xs uppercase tracking-[0.25em] text-zinc-500">Hand</div>
      <div class="flex min-h-[76px] flex-wrap gap-2">
        ${Array.from({ length: player.cardsRemaining }, () => renderRealCard(null, true, true)).join("")}
      </div>
    </div>
  `;
}

function renderPlayerSeat(player, stateLobby, isYou) {
  const isCurrentTurn = stateLobby.phase === "inRound" && stateLobby.currentTurn === player.seat;
  const seatClass = isCurrentTurn
    ? "ring-2 ring-emerald-400/50 border-emerald-400/40"
    : "border-zinc-800";

  const isYourTurn = stateLobby.phase === "inRound" && stateLobby.currentTurn === player.seat;

  return `
    <div class="rounded-3xl border ${seatClass} bg-zinc-900/85 p-5 shadow-xl shadow-black/20">
      <div class="flex items-center justify-between gap-3">
        <div>
          <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">${isYou ? "You" : "Player"}</div>
          <div class="mt-1 text-xl font-bold text-zinc-50">${escapeHtml(player.name)}</div>
        </div>
        <div class="flex gap-2">
          ${player.isHost ? `<span class="rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-semibold text-emerald-300">Host</span>` : ""}
          ${isCurrentTurn ? `<span class="rounded-full bg-emerald-400/90 px-3 py-1 text-xs font-semibold text-emerald-950">Turn</span>` : ""}
        </div>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3">
          <div class="text-xs uppercase tracking-wide text-zinc-500">Cards left</div>
          <div class="mt-1 text-2xl font-bold">${player.cardsRemaining}</div>
        </div>
        <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3">
          <div class="text-xs uppercase tracking-wide text-zinc-500">Status</div>
          <div class="mt-1 text-sm font-semibold text-zinc-100">
            ${isYou ? (isYourTurn ? "Your turn" : stateLobby.phase) : (player.connected ? "Connected" : "Disconnected")}
          </div>
        </div>
      </div>

      <div class="mt-4">
        ${renderPlayerHandBlock(player, isYou)}
      </div>
    </div>
  `;
}

function renderRevealOverlay(stateLobby) {
  if (!stateLobby.reveal || !state.revealVisible) return "";

  const tone = getRevealTone(stateLobby);
  const overlayBg =
    tone === "won"
      ? "bg-emerald-950/80"
      : tone === "lost"
        ? "bg-red-950/85"
        : "bg-black/75";

  const titleColor =
    tone === "won"
      ? "text-emerald-300"
      : tone === "lost"
        ? "text-red-300"
        : "text-zinc-100";

  const borderColor =
    tone === "won"
      ? "border-emerald-500/40"
      : tone === "lost"
        ? "border-red-500/40"
        : "border-zinc-700";

  const callerName = stateLobby.players.find((p) => p.seat === stateLobby.reveal.callerSeat)?.name || "Player";
  const claimantName = stateLobby.players.find((p) => p.seat === stateLobby.reveal.claimantSeat)?.name || "Player";
  const loserName = stateLobby.players.find((p) => p.seat === stateLobby.reveal.loserSeat)?.name || "Player";

  const revealEntries = (stateLobby.reveal.hands || [])
    .map((entry) => ({
      ...entry,
      relevantCards: getRelevantRevealCards(entry.cards, stateLobby.reveal.claim),
    }))
    .filter((entry) => entry.relevantCards.length > 0);

  return `
    <div class="fixed inset-0 z-50 flex items-center justify-center ${overlayBg} p-4">
      <div class="w-full max-w-5xl rounded-3xl border ${borderColor} bg-zinc-900/95 shadow-2xl shadow-black/50">
        <div class="border-b border-zinc-800 p-5">
          <div class="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <div class="text-xs uppercase tracking-[0.35em] text-zinc-500">Round reveal</div>
              <div class="mt-2 text-2xl font-black ${titleColor}">
                ${stateLobby.reveal.claimWasTrue ? "Claim was true" : "Claim was false"}
              </div>
              <div class="mt-2 text-sm text-zinc-200">
                <span class="font-semibold text-zinc-50">${escapeHtml(callerName)}</span>
                called lie on
                <span class="font-semibold text-zinc-50">${escapeHtml(claimantName)}</span>.
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-2">
              <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 px-4 py-3">
                <div class="text-xs uppercase tracking-wide text-zinc-500">Winner side</div>
                <div class="mt-1 text-base font-bold text-emerald-300">
                  ${stateLobby.reveal.loserSeat === stateLobby.reveal.callerSeat
                    ? escapeHtml(claimantName)
                    : escapeHtml(callerName)}
                </div>
              </div>
              <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 px-4 py-3">
                <div class="text-xs uppercase tracking-wide text-zinc-500">Loser</div>
                <div class="mt-1 text-base font-bold text-red-300">${escapeHtml(loserName)}</div>
              </div>
            </div>
          </div>
        </div>

        <div class="space-y-5 p-5">
          ${renderLastClaim(stateLobby.reveal.claim)}

          <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            ${revealEntries.length
              ? revealEntries.map((entry) => `
                <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
                  <div class="mb-2 flex items-center justify-between gap-2">
                    <div class="font-semibold text-zinc-50">${escapeHtml(entry.name)}</div>
                    <div class="text-xs ${entry.seat === stateLobby.reveal.loserSeat ? "text-red-300" : "text-zinc-400"}">
                      ${entry.seat === stateLobby.reveal.loserSeat ? "Loses round" : ""}
                    </div>
                  </div>
                  <div class="flex min-h-[84px] flex-wrap gap-2">
                    ${entry.relevantCards.map((card) => renderRealCard(card, false, false)).join("")}
                  </div>
                </div>
              `).join("")
              : `<div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 text-sm text-zinc-500">No relevant cards to reveal.</div>`}
          </div>

          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="rounded-2xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-sm text-zinc-300">
              This reveal closes automatically after 15 seconds.
            </div>

            <button id="closeReveal" class="${btnOutline}">
              Close reveal
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderLobby(stateLobby) {
  const myPlayer = stateLobby.players.find((p) => p.isYou) || stateLobby.you;
  const isHost = !!myPlayer?.isHost;
  const canStartRound = isHost && (stateLobby.phase === "lobby" || stateLobby.phase === "waitingNextRound");
  const canStartNew = isHost && stateLobby.phase === "gameOver";

  const playersSorted = [...stateLobby.players].sort((a, b) => {
    if (a.isYou) return -1;
    if (b.isYou) return 1;
    return a.seat - b.seat;
  });

  const { rankInputs, shownKickers, totalKickers } = buildRankInputs();
  const isYourTurn = stateLobby.phase === "inRound" && stateLobby.currentTurn === myPlayer?.seat;

  return `
    <div class="min-h-screen bg-zinc-950 bg-[radial-gradient(ellipse_100%_70%_at_50%_-10%,rgba(39,39,42,0.9),transparent)] p-4 text-zinc-100 md:p-6">
      <div class="mx-auto max-w-7xl space-y-6">
        <div class="rounded-3xl border border-zinc-800 bg-zinc-900/80 shadow-2xl shadow-black/30">
          <div class="border-b border-zinc-800 p-6">
            <div class="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <div class="space-y-2">
                <div class="text-xs font-semibold uppercase tracking-[0.35em] text-zinc-500">Lobby ${escapeHtml(stateLobby.lobbyCode)}</div>
                <div class="text-3xl font-black tracking-tight text-zinc-50">Zlatan Table</div>
              </div>

              <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div class="${panel}">
                  <div class="text-xs uppercase tracking-wide text-zinc-500">Phase</div>
                  <div class="mt-1 text-sm font-semibold text-zinc-100">${escapeHtml(stateLobby.phase)}</div>
                </div>
                <div class="${panel}">
                  <div class="text-xs uppercase tracking-wide text-zinc-500">Round</div>
                  <div class="mt-1 text-2xl font-bold text-zinc-50">${stateLobby.roundNumber}</div>
                </div>
                <div class="${panel}">
                  <div class="text-xs uppercase tracking-wide text-zinc-500">Current turn</div>
                  <div class="mt-1 text-sm font-semibold text-zinc-100">${escapeHtml(stateLobby.players.find((p) => p.seat === stateLobby.currentTurn)?.name || "—")}</div>
                </div>
                <div class="${panel}">
                  <div class="text-xs uppercase tracking-wide text-zinc-500">Host</div>
                  <div class="mt-1 text-sm font-semibold text-zinc-100">${escapeHtml(stateLobby.players.find((p) => p.seat === stateLobby.hostSeat)?.name || "—")}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="grid gap-4 ${isHost ? "xl:grid-cols-3" : "xl:grid-cols-2"}">
          <div class="${panel}">
            <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">Round message</div>
            <div class="mt-3 text-base leading-relaxed text-zinc-100">${escapeHtml(stateLobby.message)}</div>
          </div>

          ${isHost ? `
            <div class="${panel}">
              <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">Host controls</div>
              <div class="mt-4 grid gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1">
                  <span class="text-xs font-medium text-zinc-500">Players</span>
                  <input id="settingPlayers" type="number" min="${MIN_PLAYERS}" max="${MAX_PLAYERS}" class="${inputBase}" value="${stateLobby.settings.playerCount}" ${stateLobby.phase !== "lobby" ? "disabled" : ""} />
                </label>
                <label class="flex flex-col gap-1">
                  <span class="text-xs font-medium text-zinc-500">Starting cards</span>
                  <input id="settingCards" type="number" min="${MIN_CARDS}" max="${MAX_CARDS}" class="${inputBase}" value="${stateLobby.settings.startingCards}" ${stateLobby.phase !== "lobby" ? "disabled" : ""} />
                </label>
              </div>
              <div class="mt-3 grid gap-3 sm:grid-cols-2">
                <button id="startRound" class="${btnPrimary}" ${!canStartRound ? "disabled" : ""}>Start round</button>
                <button id="newGame" class="${btnOutline}" ${!canStartNew ? "disabled" : ""}>New game</button>
              </div>
            </div>
          ` : ""}

          ${renderLastClaim(stateLobby.lastClaim)}
        </div>

        <div class="rounded-[28px] border border-zinc-800 bg-[#0f2418] p-5 shadow-2xl shadow-black/30">
          <div class="mb-4 flex items-center justify-between gap-3">
            <div class="text-xs font-semibold uppercase tracking-[0.35em] text-emerald-200/60">Table</div>
            <div class="text-xs text-emerald-100/60">${stateLobby.players.length} players</div>
          </div>

          <div class="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
            ${playersSorted.map((player) => renderPlayerSeat(player, stateLobby, !!player.isYou)).join("")}
          </div>
        </div>

        <div class="${panel}">
          <div class="mb-4 flex items-center justify-between gap-3">
            <div class="text-xs uppercase tracking-[0.25em] text-zinc-500">Claim builder</div>
            <div class="text-xs text-zinc-500">2-10, J, Q, K, A</div>
          </div>

          <div class="grid gap-4 xl:grid-cols-[220px_minmax(0,1fr)_160px]">
            <div class="min-w-0">
              <label class="flex flex-col gap-1">
                <span class="text-xs font-medium text-zinc-500">Hand type</span>
                <select id="claimType" class="${inputBase}" ${!isYourTurn ? "disabled" : ""}>
                  ${HAND_TYPES.map((type) => `<option value="${type.value}" ${state.claimDraft.type === type.value ? "selected" : ""}>${escapeHtml(type.label)}</option>`).join("")}
                </select>
              </label>
            </div>

            <div class="min-w-0">
              <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                ${rankInputs}
              </div>
            </div>

            <div class="flex min-w-0 flex-col gap-3">
              ${shownKickers < totalKickers
                ? `<button id="addKicker" class="${btnOutline} w-full" ${!isYourTurn ? "disabled" : ""}>Add kicker</button>`
                : `<div></div>`}

              <button id="submitClaim" class="${btnPrimary} w-full" ${!isYourTurn ? "disabled" : ""}>Submit claim</button>
              <button id="callLie" class="${btnDanger} w-full" ${!(isYourTurn && stateLobby.lastClaim) ? "disabled" : ""}>Call lie</button>
            </div>
          </div>
        </div>

        <div class="${panel}">
          <div class="mb-3 text-xs uppercase tracking-[0.25em] text-zinc-500">Move history</div>
          ${
            stateLobby.history.length === 0
              ? `<div class="text-sm text-zinc-500">No moves yet this round.</div>`
              : `<div class="space-y-2">${stateLobby.history.map((entry) => `<div class="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-sm text-zinc-200">${escapeHtml(entry.text)}</div>`).join("")}</div>`
          }
        </div>
      </div>

      ${renderRevealOverlay(stateLobby)}
    </div>
  `;
}

function render() {
  if (!state.lobby) {
    app.innerHTML = renderHome();
    return;
  }
  app.innerHTML = renderLobby(state.lobby);
}

socket.addEventListener("open", () => {
  state.connected = true;
  render();
});

socket.addEventListener("message", (event) => {
  const payload = JSON.parse(event.data);

  if (payload.type === "error") {
    state.error = payload.message;
    render();
    return;
  }

  if (payload.type === "state") {
    state.lobby = payload.state;
    state.error = "";

    if (state.lobby.phase === "lobby" && state.handVisible) {
      state.handVisible = false;
    }

    syncRevealTimer(state.lobby);
    render();
  }
});

app.addEventListener("click", (event) => {
  const target = event.target;

  if (target.id === "createLobby") {
    if (!state.name.trim()) {
      state.error = "Name is required.";
      render();
      return;
    }
    send({ type: "createLobby", name: state.name.trim() });
    return;
  }

  if (target.id === "joinLobby") {
    if (!state.name.trim()) {
      state.error = "Name is required.";
      render();
      return;
    }
    if (!/^\d{4}$/.test(state.joinCode.trim())) {
      state.error = "Lobby code must be 4 digits.";
      render();
      return;
    }
    send({ type: "joinLobby", name: state.name.trim(), code: state.joinCode.trim() });
    return;
  }

  if (target.id === "toggleHand") {
    state.handVisible = !state.handVisible;
    render();
    return;
  }

  if (target.id === "addKicker") {
    state.claimDraft.visibleKickers += 1;
    render();
    return;
  }

  if (target.id === "submitClaim") {
    send({ type: "submitClaim", draft: state.claimDraft });
    state.claimDraft = { type: "high", ranks: ["", "", "", ""], visibleKickers: 0 };
    return;
  }

  if (target.id === "callLie") {
    send({ type: "callLie" });
    return;
  }

  if (target.id === "closeReveal") {
    closeRevealNow();
    render();
    return;
  }

  if (target.id === "startRound") {
    const playerCount = Number(document.getElementById("settingPlayers")?.value || 0);
    const startingCards = Number(document.getElementById("settingCards")?.value || 0);

    if (state.lobby?.phase === "lobby") {
      send({ type: "hostSettings", playerCount, startingCards });
      window.setTimeout(() => {
        send({ type: "startRound" });
      }, 60);
      return;
    }

    send({ type: "startRound" });
    return;
  }

  if (target.id === "newGame") {
    send({ type: "newGame" });
  }
});

app.addEventListener("input", (event) => {
  const target = event.target;

  if (target.id === "playerName") {
    state.name = target.value;
    return;
  }

  if (target.id === "joinCode") {
    state.joinCode = target.value.replace(/\D/g, "").slice(0, 4);
    return;
  }

  if (target.dataset.rankIndex != null) {
    const index = Number(target.dataset.rankIndex);
    const nextRanks = [...state.claimDraft.ranks];
    nextRanks[index] = normalizeRankInput(target.value);
    state.claimDraft.ranks = nextRanks;
    return;
  }
});

app.addEventListener("change", (event) => {
  const target = event.target;

  if (target.id === "claimType") {
    state.claimDraft = {
      type: target.value,
      ranks: ["", "", "", ""],
      visibleKickers: 0,
    };
    render();
  }
});

render();