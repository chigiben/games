export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
export const SUITS = ["♠", "♥", "♦", "♣"];
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const MIN_CARDS = 1;
export const MAX_CARDS = 10;

export const HAND_TYPES = [
  { value: "high", label: "High card", fields: ["Rank"] },
  { value: "pair", label: "Pair", fields: ["Pair rank", "Kicker"] },
  { value: "twoPair", label: "Two pair", fields: ["First pair", "Second pair", "Kicker"] },
  { value: "trips", label: "Three of a kind", fields: ["Trips rank", "Kicker"] },
  { value: "fullHouse", label: "Full house", fields: ["Trips rank", "Pair rank"] },
  { value: "quads", label: "Four of a kind", fields: ["Quads rank", "Kicker"] },
];

const TYPE_ORDER = { high: 0, pair: 1, twoPair: 2, trips: 3, fullHouse: 4, quads: 5 };

export function isValidRank(rank) {
  return RANKS.includes(rank);
}

export function rankValue(rank) {
  return RANKS.indexOf(rank);
}

function compareRanksDesc(a, b) {
  return rankValue(b) - rankValue(a);
}

function makeDeck() {
  const deck = [];
  for (const rank of RANKS) {
    for (const suit of SUITS) {
      deck.push({
        id: `${rank}${suit}`,
        rank,
        suit,
      });
    }
  }
  validateDeck(deck);
  return deck;
}

function validateDeck(deck) {
  const seen = new Set();
  const rankCounts = Object.fromEntries(RANKS.map((rank) => [rank, 0]));

  for (const card of deck) {
    const key = `${card.rank}-${card.suit}`;
    if (seen.has(key)) {
      throw new Error(`Invalid deck: duplicate card ${key}`);
    }
    seen.add(key);

    if (!RANKS.includes(card.rank) || !SUITS.includes(card.suit)) {
      throw new Error(`Invalid deck: bad card ${key}`);
    }

    rankCounts[card.rank] += 1;
    if (rankCounts[card.rank] > 4) {
      throw new Error(`Invalid deck: more than 4 cards of rank ${card.rank}`);
    }
  }

  if (deck.length !== 52) {
    throw new Error(`Invalid deck: expected 52 cards, got ${deck.length}`);
  }
}

function validateHands(hands) {
  const seen = new Set();
  const rankCounts = Object.fromEntries(RANKS.map((rank) => [rank, 0]));

  for (const hand of hands) {
    for (const card of hand) {
      const key = `${card.rank}-${card.suit}`;
      if (seen.has(key)) {
        throw new Error(`Invalid deal: duplicate card ${key}`);
      }
      seen.add(key);

      rankCounts[card.rank] += 1;
      if (rankCounts[card.rank] > 4) {
        throw new Error(`Invalid deal: more than 4 cards of rank ${card.rank}`);
      }
    }
  }
}

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createCounts(playerCount, startingCards) {
  return Array.from({ length: playerCount }, () => startingCards);
}

export function dealRound(counts) {
  const deck = shuffle(makeDeck());
  let cursor = 0;

  const hands = counts.map((count) => {
    const hand = deck.slice(cursor, cursor + count);
    cursor += count;
    return hand;
  });

  validateHands(hands);
  return hands;
}

export function nextSeat(player, playerCount) {
  return player === playerCount ? 1 : player + 1;
}

function countRanks(cards) {
  return cards.reduce((acc, card) => {
    acc[card.rank] = (acc[card.rank] || 0) + 1;
    return acc;
  }, {});
}

function sortUniqueRanksDesc(ranks) {
  return [...new Set(ranks)].sort(compareRanksDesc);
}

function normalizeClaim(claim) {
  const filled = (claim.ranks || [])
    .map((r) => String(r || "").trim().toUpperCase())
    .filter(Boolean);

  switch (claim.type) {
    case "high":
      return { type: "high", main: [filled[0]], kickers: [] };

    case "pair": {
      const pairRank = filled[0];
      const kickers = sortUniqueRanksDesc(
        filled.slice(1).filter((r) => r && r !== pairRank)
      );
      return { type: "pair", main: [pairRank], kickers };
    }

    case "twoPair": {
      const pairRanks = sortUniqueRanksDesc(filled.slice(0, 2));
      return {
        type: "twoPair",
        main: pairRanks,
        kickers: filled[2] ? [filled[2]] : [],
      };
    }

    case "trips": {
      const tripsRank = filled[0];
      const kickers = sortUniqueRanksDesc(
        filled.slice(1).filter((r) => r && r !== tripsRank)
      );
      return { type: "trips", main: [tripsRank], kickers };
    }

    case "fullHouse":
      return { type: "fullHouse", main: [filled[0], filled[1]], kickers: [] };

    case "quads":
      return {
        type: "quads",
        main: [filled[0]],
        kickers: filled[1] ? [filled[1]] : [],
      };

    default:
      return null;
  }
}

function claimVector(claim) {
  return [
    TYPE_ORDER[claim.type],
    ...claim.main.map(rankValue),
    ...claim.kickers.map(rankValue),
  ];
}

export function compareClaims(a, b) {
  const av = claimVector(a);
  const bv = claimVector(b);
  const max = Math.max(av.length, bv.length);

  for (let i = 0; i < max; i += 1) {
    const left = av[i] ?? -1;
    const right = bv[i] ?? -1;
    if (left !== right) return left - right;
  }

  return 0;
}

export function claimToText(claim) {
  if (!claim) return "";
  if (claim.type === "high") return `${claim.main[0]}`;
  if (claim.type === "pair") {
    return claim.kickers.length
      ? `Pair of ${claim.main[0]} with ${claim.kickers.join(", ")}`
      : `Pair of ${claim.main[0]}`;
  }
  if (claim.type === "twoPair") {
    return claim.kickers.length
      ? `Two pair: ${claim.main[0]} and ${claim.main[1]} with ${claim.kickers[0]}`
      : `Two pair: ${claim.main[0]} and ${claim.main[1]}`;
  }
  if (claim.type === "trips") {
    return claim.kickers.length
      ? `Trips ${claim.main[0]} with ${claim.kickers.join(", ")}`
      : `Trips ${claim.main[0]}`;
  }
  if (claim.type === "fullHouse") return `Full house: ${claim.main[0]} over ${claim.main[1]}`;
  if (claim.type === "quads") {
    return claim.kickers.length
      ? `Quads ${claim.main[0]} with ${claim.kickers[0]}`
      : `Quads ${claim.main[0]}`;
  }
  return "";
}

export function validateClaimDraft(draft) {
  const normalized = normalizeClaim(draft);
  if (!normalized) return { ok: false, error: "Invalid claim." };

  const needed = HAND_TYPES.find((t) => t.value === draft.type)?.fields.length ?? 0;
  const filled = (draft.ranks || [])
    .slice(0, needed)
    .map((r) => String(r || "").trim().toUpperCase())
    .filter(Boolean);

  const requiredCount = draft.type === "high" ? 1 : draft.type === "fullHouse" ? 2 : 1;

  if (filled.length < requiredCount) {
    return { ok: false, error: "Fill the required rank fields for this hand type." };
  }

  if (![...normalized.main, ...normalized.kickers].every(isValidRank)) {
    return { ok: false, error: "Use only 2-10, J, Q, K, A." };
  }

  if (draft.type === "twoPair") {
    if (normalized.main.length !== 2 || normalized.main[0] === normalized.main[1]) {
      return { ok: false, error: "Two pair must use two different pair ranks." };
    }
    if (normalized.kickers[0] && normalized.main.includes(normalized.kickers[0])) {
      return { ok: false, error: "The kicker must be different from both pair ranks." };
    }
  }

  if (draft.type === "fullHouse" && normalized.main[0] === normalized.main[1]) {
    return { ok: false, error: "Trips rank and pair rank must be different." };
  }

  if (["pair", "trips", "quads"].includes(draft.type) &&
      normalized.kickers.includes(normalized.main[0])) {
    return { ok: false, error: "Kickers must be different from the made hand rank." };
  }

  const totalCardsUsed =
    draft.type === "high"
      ? 1
      : draft.type === "pair"
        ? 2 + normalized.kickers.length
        : draft.type === "twoPair"
          ? 4 + normalized.kickers.length
          : draft.type === "trips"
            ? 3 + normalized.kickers.length
            : draft.type === "fullHouse"
              ? 5
              : 4 + normalized.kickers.length;

  if (totalCardsUsed > 5) {
    return { ok: false, error: "A claim cannot use more than 5 cards." };
  }

  return { ok: true, claim: normalized };
}

export function claimExists(allCards, claim) {
  const counts = countRanks(allCards);
  const availableRanks = Object.keys(counts);

  if (claim.type === "high") {
    return (counts[claim.main[0]] || 0) >= 1;
  }

  if (claim.type === "pair") {
    return (
      (counts[claim.main[0]] || 0) >= 2 &&
      claim.kickers.every((rank) => (counts[rank] || 0) >= 1)
    );
  }

  if (claim.type === "twoPair") {
    if ((counts[claim.main[0]] || 0) < 2) return false;
    if ((counts[claim.main[1]] || 0) < 2) return false;
    return !claim.kickers.length || (counts[claim.kickers[0]] || 0) >= 1;
  }

  if (claim.type === "trips") {
    return (
      (counts[claim.main[0]] || 0) >= 3 &&
      claim.kickers.every((rank) => (counts[rank] || 0) >= 1)
    );
  }

  if (claim.type === "fullHouse") {
    return (counts[claim.main[0]] || 0) >= 3 && (counts[claim.main[1]] || 0) >= 2;
  }

  if (claim.type === "quads") {
    return (
      (counts[claim.main[0]] || 0) >= 4 &&
      (!claim.kickers.length ||
        availableRanks.some(
          (rank) => rank === claim.kickers[0] && rank !== claim.main[0] && counts[rank] >= 1
        ))
    );
  }

  return false;
}