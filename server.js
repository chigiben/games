import express from "express";
import http from "http";
import { WebSocketServer } from "ws";
import path from "path";
import { fileURLToPath } from "url";
import {
  MIN_PLAYERS,
  MAX_PLAYERS,
  MIN_CARDS,
  MAX_CARDS,
  createCounts,
  dealRound,
  nextSeat,
  validateClaimDraft,
  compareClaims,
  claimToText,
  claimExists,
} from "./src/gameLogic.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = process.env.PORT || 5951;

const app = express();
app.use(express.static(__dirname));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const lobbies = new Map();
const clients = new Map();

function makeCode() {
  let code = "";
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (lobbies.has(code));
  return code;
}

function send(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastLobby(code) {
  const lobby = lobbies.get(code);
  if (!lobby) return;

  for (const player of lobby.players) {
    const ws = player.ws;
    const yourSeat = player.seat;
    send(ws, {
      type: "state",
      state: publicStateForSeat(lobby, yourSeat),
    });
  }
}

function publicStateForSeat(lobby, seat) {
  const you = lobby.players.find((p) => p.seat === seat) || null;
  return {
    lobbyCode: lobby.code,
    hostSeat: lobby.hostSeat,
    phase: lobby.phase,
    settings: {
      playerCount: lobby.settings.playerCount,
      startingCards: lobby.settings.startingCards,
    },
    roundNumber: lobby.roundNumber,
    currentTurn: lobby.currentTurn,
    starter: lobby.starter,
    winnerSeat: lobby.winnerSeat,
    message: lobby.message,
    lastClaim: lobby.lastClaim,
    history: lobby.history,
    players: lobby.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      connected: p.connected,
      cardsRemaining: p.cardsRemaining,
      isHost: p.seat === lobby.hostSeat,
      isYou: p.seat === seat,
      hand: p.seat === seat ? p.hand : [],
    })),
    you: you
      ? {
          seat: you.seat,
          name: you.name,
          connected: you.connected,
          cardsRemaining: you.cardsRemaining,
          hand: you.hand,
        }
      : null,
    reveal: lobby.reveal
      ? {
          ...lobby.reveal,
          hands: lobby.reveal.hands.map((entry) => ({
            seat: entry.seat,
            name: entry.name,
            cards: entry.cards,
          })),
        }
      : null,
  };
}

function getActiveSeats(lobby) {
  return lobby.players.filter((p) => p.cardsRemaining > 0).map((p) => p.seat);
}

function getPlayer(lobby, seat) {
  return lobby.players.find((p) => p.seat === seat) || null;
}

function nextActiveSeat(lobby, fromSeat) {
  let next = fromSeat;
  do {
    next = nextSeat(next, lobby.settings.playerCount);
  } while (getPlayer(lobby, next)?.cardsRemaining <= 0);
  return next;
}

function resetRoundTransientState(lobby) {
  lobby.lastClaim = null;
  lobby.history = [];
  lobby.reveal = null;
}

function beginRound(lobby, initiatedByHost = false) {
  if (lobby.winnerSeat) {
    lobby.phase = "gameOver";
    lobby.message = `${getPlayer(lobby, lobby.winnerSeat)?.name || "Winner"} wins the game. Press New game to play again.`;
    return;
  }

  const counts = lobby.players.map((p) => p.cardsRemaining);
  const hands = dealRound(counts);
  let handIndex = 0;
  for (const player of lobby.players) {
    player.hand = hands[handIndex++] || [];
  }

  resetRoundTransientState(lobby);
  lobby.phase = "inRound";
  lobby.currentTurn = lobby.starter;
  lobby.message = initiatedByHost && lobby.roundNumber === 1
    ? `${getPlayer(lobby, lobby.currentTurn)?.name || "Player"} opens round 1.`
    : `${getPlayer(lobby, lobby.currentTurn)?.name || "Player"} opens round ${lobby.roundNumber}.`;
}

function finishRound(lobby, loserSeat, callerSeat, claimWasTrue) {
  const claimantSeat = lobby.lastClaim?.player || null;
  const loser = getPlayer(lobby, loserSeat);
  if (!loser) return;

  loser.cardsRemaining = Math.max(0, loser.cardsRemaining - 1);

  lobby.reveal = {
    callerSeat,
    claimantSeat,
    loserSeat,
    claimWasTrue,
    claim: lobby.lastClaim,
    hands: lobby.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      cards: p.hand,
    })),
  };

  const activeSeats = getActiveSeats(lobby);
  if (activeSeats.length === 1) {
    lobby.winnerSeat = activeSeats[0];
    lobby.phase = "gameOver";
    lobby.message = `${getPlayer(lobby, activeSeats[0])?.name || "Winner"} wins the game. Press New game to play again.`;
    return;
  }

  lobby.roundNumber += 1;
  lobby.starter = nextActiveSeat(lobby, loserSeat);
  lobby.currentTurn = lobby.starter;
  lobby.phase = "waitingNextRound";
  lobby.message = `${loser.name} loses the round and drops one card. Host can start round ${lobby.roundNumber}.`;
}

function createLobby(ws, name) {
  const code = makeCode();
  const lobby = {
    code,
    hostSeat: 1,
    phase: "lobby",
    settings: {
      playerCount: 4,
      startingCards: 4,
    },
    roundNumber: 1,
    starter: 1,
    currentTurn: 1,
    winnerSeat: null,
    message: "Lobby created. Host can set players and cards, then start the round.",
    lastClaim: null,
    history: [],
    reveal: null,
    players: [
      {
        seat: 1,
        name,
        ws,
        connected: true,
        cardsRemaining: 4,
        hand: [],
      },
    ],
  };

  lobbies.set(code, lobby);
  clients.set(ws, { code, seat: 1 });
  broadcastLobby(code);
}

function joinLobby(ws, code, name) {
  const lobby = lobbies.get(code);
  if (!lobby) {
    send(ws, { type: "error", message: "Lobby not found." });
    return;
  }

  if (lobby.phase !== "lobby") {
    send(ws, { type: "error", message: "This lobby already started." });
    return;
  }

  if (lobby.players.length >= lobby.settings.playerCount) {
    send(ws, { type: "error", message: "This lobby is full." });
    return;
  }

  const seat = lobby.players.length + 1;
  lobby.players.push({
    seat,
    name,
    ws,
    connected: true,
    cardsRemaining: lobby.settings.startingCards,
    hand: [],
  });

  clients.set(ws, { code, seat });
  lobby.message = `${name} joined the lobby.`;
  broadcastLobby(code);
}

function handleHostSettings(lobby, ws, playerCount, startingCards) {
  const meta = clients.get(ws);
  if (!meta || meta.seat !== lobby.hostSeat) return;
  if (lobby.phase !== "lobby") return;

  const safePlayers = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, Number(playerCount) || 0));
  const safeCards = Math.max(MIN_CARDS, Math.min(MAX_CARDS, Number(startingCards) || 0));

  lobby.settings.playerCount = safePlayers;
  lobby.settings.startingCards = safeCards;

  while (lobby.players.length > safePlayers) {
    const removed = lobby.players.pop();
    if (removed) {
      send(removed.ws, { type: "error", message: "Host changed the lobby size and removed your seat." });
      clients.delete(removed.ws);
      try {
        removed.ws.close();
      } catch {}
    }
  }

  for (const player of lobby.players) {
    player.cardsRemaining = safeCards;
    player.hand = [];
  }

  lobby.message = `Lobby updated: ${safePlayers} players, ${safeCards} starting cards.`;
  broadcastLobby(lobby.code);
}

function handleStartRound(lobby, ws) {
  const meta = clients.get(ws);
  if (!meta || meta.seat !== lobby.hostSeat) return;

  if (lobby.phase === "lobby") {
    if (lobby.players.length < 2) {
      send(ws, { type: "error", message: "At least 2 players are required." });
      return;
    }

    if (lobby.players.length !== lobby.settings.playerCount) {
      send(ws, {
        type: "error",
        message: `Waiting for players. ${lobby.settings.playerCount} seats required, ${lobby.players.length} joined.`,
      });
      return;
    }

    lobby.roundNumber = 1;
    lobby.winnerSeat = null;
    lobby.starter = 1;
    lobby.players.forEach((player) => {
      player.cardsRemaining = lobby.settings.startingCards;
      player.hand = [];
    });
    beginRound(lobby, true);
    broadcastLobby(lobby.code);
    return;
  }

  if (lobby.phase === "waitingNextRound") {
    beginRound(lobby, true);
    broadcastLobby(lobby.code);
  }
}

function handleNewGame(lobby, ws) {
  const meta = clients.get(ws);
  if (!meta || meta.seat !== lobby.hostSeat) return;

  lobby.phase = "lobby";
  lobby.roundNumber = 1;
  lobby.starter = 1;
  lobby.currentTurn = 1;
  lobby.winnerSeat = null;
  lobby.lastClaim = null;
  lobby.history = [];
  lobby.reveal = null;
  lobby.message = "New game ready. Host can start round 1.";
  lobby.players.forEach((player) => {
    player.cardsRemaining = lobby.settings.startingCards;
    player.hand = [];
  });

  broadcastLobby(lobby.code);
}

function handleSubmitClaim(lobby, ws, draft) {
  const meta = clients.get(ws);
  if (!meta) return;
  if (lobby.phase !== "inRound") return;

  const seat = meta.seat;
  const player = getPlayer(lobby, seat);
  if (!player || player.cardsRemaining <= 0) return;
  if (lobby.currentTurn !== seat) return;

  const validation = validateClaimDraft(draft);
  if (!validation.ok) {
    send(ws, { type: "error", message: validation.error });
    return;
  }

  const nextClaim = { ...validation.claim, player: seat };

  if (lobby.lastClaim && compareClaims(nextClaim, lobby.lastClaim) <= 0) {
    send(ws, { type: "error", message: "The new claim must be stronger than the previous claim." });
    return;
  }

  lobby.lastClaim = nextClaim;
  lobby.history.push({
    type: "claim",
    text: `${player.name} claimed ${claimToText(nextClaim)}.`,
  });
  lobby.currentTurn = nextActiveSeat(lobby, seat);
  lobby.message = `${player.name} claimed ${claimToText(nextClaim)}.`;
  broadcastLobby(lobby.code);
}

function handleCallLie(lobby, ws) {
  const meta = clients.get(ws);
  if (!meta) return;
  if (lobby.phase !== "inRound") return;

  const seat = meta.seat;
  const caller = getPlayer(lobby, seat);
  if (!caller || caller.cardsRemaining <= 0) return;
  if (lobby.currentTurn !== seat) return;
  if (!lobby.lastClaim) {
    send(ws, { type: "error", message: "There is no claim to challenge yet." });
    return;
  }

  const allCards = lobby.players.flatMap((p) => p.hand);
  const claimWasTrue = claimExists(allCards, lobby.lastClaim);
  const loserSeat = claimWasTrue ? seat : lobby.lastClaim.player;
  const claimant = getPlayer(lobby, lobby.lastClaim.player);

  lobby.history.push({
    type: "call",
    text: `${caller.name} called lie on ${claimant?.name || "Player"}. ${claimWasTrue ? "The claim was true." : "The claim was false."}`,
  });

  finishRound(lobby, loserSeat, seat, claimWasTrue);
  broadcastLobby(lobby.code);
}

wss.on("connection", (ws) => {
  send(ws, { type: "hello" });

  ws.on("message", (message) => {
    let payload;
    try {
      payload = JSON.parse(String(message));
    } catch {
      send(ws, { type: "error", message: "Invalid message." });
      return;
    }

    if (payload.type === "createLobby") {
      const name = String(payload.name || "").trim();
      if (!name) {
        send(ws, { type: "error", message: "Name is required." });
        return;
      }
      createLobby(ws, name);
      return;
    }

    if (payload.type === "joinLobby") {
      const name = String(payload.name || "").trim();
      const code = String(payload.code || "").trim();
      if (!name) {
        send(ws, { type: "error", message: "Name is required." });
        return;
      }
      if (!/^\d{4}$/.test(code)) {
        send(ws, { type: "error", message: "Lobby code must be 4 digits." });
        return;
      }
      joinLobby(ws, code, name);
      return;
    }

    const meta = clients.get(ws);
    if (!meta) {
      send(ws, { type: "error", message: "Join or create a lobby first." });
      return;
    }

    const lobby = lobbies.get(meta.code);
    if (!lobby) {
      send(ws, { type: "error", message: "Lobby no longer exists." });
      return;
    }

    if (payload.type === "hostSettings") {
      handleHostSettings(lobby, ws, payload.playerCount, payload.startingCards);
      return;
    }

    if (payload.type === "startRound") {
      handleStartRound(lobby, ws);
      return;
    }

    if (payload.type === "newGame") {
      handleNewGame(lobby, ws);
      return;
    }

    if (payload.type === "submitClaim") {
      handleSubmitClaim(lobby, ws, payload.draft);
      return;
    }

    if (payload.type === "callLie") {
      handleCallLie(lobby, ws);
    }
  });

  ws.on("close", () => {
    const meta = clients.get(ws);
    if (!meta) return;

    const lobby = lobbies.get(meta.code);
    clients.delete(ws);

    if (!lobby) return;

    const player = getPlayer(lobby, meta.seat);
    if (player) {
      player.connected = false;
      player.ws = null;
    }

    const everyoneGone = lobby.players.every((p) => !p.connected);
    if (everyoneGone) {
      lobbies.delete(meta.code);
      return;
    }

    lobby.message = `${player?.name || "A player"} disconnected.`;
    broadcastLobby(meta.code);
  });
});

server.listen(PORT, () => {
  console.log(`Zlatan Table LAN running on http://localhost:${PORT}`);
});