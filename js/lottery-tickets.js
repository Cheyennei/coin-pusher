/**
 * 刮刮乐票种配置、随机票面生成器与判奖渲染器
 */

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickWeighted(table) {
  const total = table.reduce((sum, item) => sum + item.w, 0);
  let r = Math.random() * total;
  for (const item of table) {
    r -= item.w;
    if (r <= 0) return item;
  }
  return table[table.length - 1];
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

const prizeCoins = amount => amount * 2;

const PICKAXE_BONUS = 500;

function formatMoney(amount) {
  return prizeCoins(amount).toLocaleString("zh-CN") + " 币";
}

// 实体刮刮乐传统中文大写防伪金额对照
const CN_AMOUNT_MAP = {
  2: "贰币",
  5: "伍币",
  10: "拾币",
  15: "拾伍币",
  20: "贰拾币",
  30: "叁拾币",
  40: "肆拾币",
  50: "伍拾币",
  60: "陆拾币",
  100: "壹佰币",
  150: "壹佰伍拾",
  200: "贰佰币",
  300: "叁佰币",
  500: "伍佰币",
  1000: "壹仟币",
  2000: "贰仟币",
  5000: "伍仟币",
  2400: "贰仟肆佰币",
  3000: "叁仟币"
};

function toChineseCap(amount) {
  const coins = prizeCoins(amount);
  return CN_AMOUNT_MAP[coins] ?? `${coins}币`;
}

// 实体票数字下方防伪拼音简码（如 08 -> LBA, 23 -> ERS）
const DIGIT_CODES = ["LIN", "YII", "ERR", "SAN", "SII", "WUU", "LIU", "QII", "BAA", "JIU"];
function numVerifyCode(n) {
  const s = pad2(n);
  const d1 = Number(s[0]);
  const d2 = Number(s[1]);
  return (d1 === 0 ? "Z" : DIGIT_CODES[d1].slice(0, 2)) + DIGIT_CODES[d2].slice(0, 2);
}

export const TICKET_TYPES = [
  {
    id: "lucky3",
    name: "幸运三连星",
    price: 20,
    jackpot: 2000,
    modeTag: "三同金额",
    icon: "🌟",
    themeClass: "theme-lucky3",
    accent: "#ef4444",
    gradient: "linear-gradient(135deg, #ff5f6d, #ffc371)",
    series: "经典即开型 · J02-幸运星",
    tagline: "刮出3个相同金额即中该奖 · 🌟星耀翻倍",
    ruleText: "玩法：九宫格内刮出 3 个相同金额即中该金额；若同时刮出「🌟2X」标志，中奖金额翻 2 倍！",
    foilTheme: {
      baseStops: ["#dfe4ea", "#b8c1cc", "#f1f5f9", "#9aa3af", "#d4dae2"],
      watermark: "刮开此格",
      shavingColors: ["#e2e8f0", "#cbd5e1", "#94a3b8", "#f8fafc"],
      guideInk: "#1e293b",
      guideSubInk: "rgba(30, 41, 59, 0.72)",
      guideBorder: "rgba(51, 65, 85, 0.42)"
    },
    generate() {
      const tiers = [2, 5, 10, 20, 50, 100, 500, 1000];
      const outcome = pickWeighted([
        { win: false, w: 65 },
        { win: true, amount: 2, double: false, w: 25 },
        { win: true, amount: 5, double: false, w: 7 },
        { win: true, amount: 5, double: true, w: 1.6 },
        { win: true, amount: 10, double: false, w: 1 },
        { win: true, amount: 20, double: true, w: 0.25 },
        { win: true, amount: 50, double: false, w: 0.1 },
        { win: true, amount: 100, double: true, w: 0.04 },
        { win: true, amount: 500, double: true, w: 0.009 },
        { win: true, amount: 1000, double: false, w: 0.001 }
      ]);

      const cells = [];
      const counts = {};

      if (outcome.win) {
        for (let i = 0; i < 3; i++) {
          cells.push({ type: "amount", amount: outcome.amount });
        }
        counts[outcome.amount] = 3;

        if (outcome.double) {
          cells.push({ type: "star", label: "🌟", sub: "奖金×2" });
        }

        const otherTiers = tiers.filter((t) => t !== outcome.amount);
        const teaseAmount = otherTiers[randInt(Math.max(0, otherTiers.length - 3), otherTiers.length - 1)];
        cells.push({ type: "amount", amount: teaseAmount });
        cells.push({ type: "amount", amount: teaseAmount });
        counts[teaseAmount] = 2;

        while (cells.length < 9) {
          const cand = otherTiers[randInt(0, otherTiers.length - 1)];
          if ((counts[cand] || 0) < 2) {
            counts[cand] = (counts[cand] || 0) + 1;
            cells.push({ type: "amount", amount: cand });
          }
        }
      } else {
        const highTease = [100, 500, 1000][randInt(0, 2)];
        cells.push({ type: "amount", amount: highTease });
        cells.push({ type: "amount", amount: highTease });
        counts[highTease] = 2;

        while (cells.length < 9) {
          const cand = tiers[randInt(0, tiers.length - 1)];
          if ((counts[cand] || 0) < 2) {
            counts[cand] = (counts[cand] || 0) + 1;
            cells.push({ type: "amount", amount: cand });
          }
        }
      }

      const finalCells = shuffle(cells);
      const verifyCounts = {};
      let hasStar = false;
      finalCells.forEach((c) => {
        if (c.type === "star") hasStar = true;
        else verifyCounts[c.amount] = (verifyCounts[c.amount] || 0) + 1;
      });

      let baseWin = 0;
      let matchedAmount = null;
      for (const [amt, cnt] of Object.entries(verifyCounts)) {
        if (cnt >= 3) {
          matchedAmount = Number(amt);
          baseWin += matchedAmount;
        }
      }
      const totalWin = baseWin > 0 && hasStar ? baseWin * 2 : baseWin;

      finalCells.forEach((c) => {
        c.isWin =
          (matchedAmount !== null && c.type === "amount" && c.amount === matchedAmount) ||
          (matchedAmount !== null && c.type === "star");
      });

      let summary = "很遗憾，差一个相同金额就凑齐三连星啦";
      if (totalWin > 0) {
        summary = hasStar
          ? `凑齐3个 ${formatMoney(matchedAmount)} 并触发 🌟双倍暴击！`
          : `成功凑齐3个 ${formatMoney(matchedAmount)}（${toChineseCap(matchedAmount)}）！`;
      }

      return {
        cells: finalCells,
        totalWin: prizeCoins(totalWin),
        summary,
        renderHTML() {
          return `
            <div class="zone-box">
              <div class="zone-title">✨ 幸运九宫奖区（三同金额即中 · 🌟翻2倍）</div>
              <div class="grid-3x3">
                ${finalCells
                  .map((c, idx) =>
                    c.type === "star"
                      ? `<div class="prize-cell" data-foil-spot="1" data-cell-kind="lucky3" data-win="${c.isWin ? 1 : 0}" data-win-group="${c.isWin ? "star" : ""}" data-idx="${idx}">
                          <span class="cell-symbol">🌟 2X</span>
                          <span class="cell-amount">双倍星耀</span>
                          <span class="cn-cap">贰倍翻番</span>
                        </div>`
                      : `<div class="prize-cell" data-foil-spot="1" data-cell-kind="lucky3" data-win="${c.isWin ? 1 : 0}" data-win-group="${c.isWin ? "lucky3-main" : ""}" data-idx="${idx}">
                          <span class="cell-symbol">${formatMoney(c.amount)}</span>
                          <span class="cn-cap">${toChineseCap(c.amount)}</span>
                        </div>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        }
      };
    }
  },

  {
    id: "tictactoe",
    name: "招财九宫连线",
    price: 50,
    jackpot: 10000,
    modeTag: "井字连线",
    icon: "🧧",
    themeClass: "theme-tictactoe",
    accent: "#f59e0b",
    gradient: "linear-gradient(135deg, #f59e0b, #ea580c)",
    series: "民俗喜庆型 · J05-招财进宝",
    tagline: "横竖斜任意三连同图即中对应奖金 · 可多线叠加",
    ruleText: "玩法：左侧九宫格内，横、竖、斜任意连成 3 个相同吉祥物，即赢右侧奖金表对应金额（多线可叠加）！",
    foilTheme: {
      baseStops: ["#fceabb", "#e8b948", "#fff4cf", "#c7911e", "#f3cf7a"],
      watermark: "招财进宝",
      shavingColors: ["#fef08a", "#f59e0b", "#fde68a", "#fffbeb"],
      guideInk: "#5c2408",
      guideSubInk: "rgba(92, 36, 8, 0.74)",
      guideBorder: "rgba(124, 45, 18, 0.45)"
    },
    generate() {
      const prizeSymbols = [
        { sym: "🏮", code: "HONGDENG", prize: 5 },
        { sym: "🧧", code: "FUDAI", prize: 15 },
        { sym: "💰", code: "YUANBAO", prize: 50 },
        { sym: "💎", code: "BAOZUAN", prize: 200 },
        { sym: "👑", code: "HUANGGUAN", prize: 5000 }
      ];
      const fillers = [
        { sym: "🍑", code: "SHOUTAO" },
        { sym: "🍊", code: "JINJU" },
        { sym: "🎐", code: "FENGLING" },
        { sym: "🪭", code: "ZHEZISHAN" }
      ];
      const lines = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6]
      ];

      const plan = pickWeighted([
        { mode: "lose", w: 67 },
        { mode: "single", symIdx: 0, w: 21 },
        { mode: "single", symIdx: 1, w: 8 },
        { mode: "double", symIdxA: 0, symIdxB: 1, w: 2 },
        { mode: "single", symIdx: 2, w: 1.6 },
        { mode: "double", symIdxA: 1, symIdxB: 2, w: 0.3 },
        { mode: "single", symIdx: 3, w: 0.095 },
        { mode: "single", symIdx: 4, w: 0.005 }
      ]);

      const evaluateBoard = (board) => {
        let total = 0;
        const winCells = new Set();
        const winSyms = new Set();
        const cellLineGroups = {};
        lines.forEach(([a, b, c], lineId) => {
          if (board[a] && board[a].sym === board[b].sym && board[b].sym === board[c].sym) {
            const found = prizeSymbols.find((p) => p.sym === board[a].sym);
            if (found) {
              total += found.prize;
              [a, b, c].forEach((idx) => {
                winCells.add(idx);
                cellLineGroups[idx] = `ttt-line-${lineId}`;
              });
              winSyms.add(found.sym);
            }
          }
        });
        return { total, winCells, winSyms, cellLineGroups };
      };

      let board = new Array(9).fill(null);
      const allPool = [...prizeSymbols.slice(0, 3), ...fillers];

      for (let attempt = 0; attempt < 60; attempt++) {
        board = new Array(9).fill(null);

        if (plan.mode === "single") {
          const line = lines[randInt(0, lines.length - 1)];
          const targetObj = prizeSymbols[plan.symIdx];
          line.forEach((idx) => (board[idx] = targetObj));
        } else if (plan.mode === "double") {
          const rowPair = shuffle([0, 1, 2]).slice(0, 2);
          lines[rowPair[0]].forEach((idx) => (board[idx] = prizeSymbols[plan.symIdxA]));
          lines[rowPair[1]].forEach((idx) => (board[idx] = prizeSymbols[plan.symIdxB]));
        } else {
          const teaseIndices = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]).slice(0, 2);
          teaseIndices.forEach((idx) => (board[idx] = prizeSymbols[4]));
        }

        for (let i = 0; i < 9; i++) {
          if (!board[i]) {
            const pool = attempt === 59 ? fillers : allPool;
            board[i] = pool[randInt(0, pool.length - 1)];
          }
        }

        const check = evaluateBoard(board);
        if (plan.mode === "lose" && check.total === 0) break;
        const expected = plan.mode === "single" ? prizeSymbols[plan.symIdx].prize
          : plan.mode === "double" ? prizeSymbols[plan.symIdxA].prize + prizeSymbols[plan.symIdxB].prize : 0;
        if (check.total === expected) break;
      }

      const { total: totalWin, winCells, winSyms, cellLineGroups } = evaluateBoard(board);
      const summary =
        totalWin > 0
          ? `吉祥三连线成功（${Array.from(winSyms).join(" ")}），共赢得 ${formatMoney(totalWin)}！`
          : "差一格就连成一线了，换张好尾号再试！";

      return {
        totalWin: prizeCoins(totalWin),
        summary,
        renderHTML() {
          return `
            <div class="ttt-layout">
              <div class="zone-box" data-ttt-board="1">
                <div class="zone-title">🎲 招财九宫棋盘（三连同图即中）</div>
                <div class="grid-3x3">
                  ${board
                    .map(
                      (item, idx) => `
                    <div class="prize-cell" data-foil-spot="1" data-cell-kind="ttt" data-win="${winCells.has(idx) ? 1 : 0}" data-win-group="${cellLineGroups[idx] || ""}">
                      <span class="cell-symbol" style="font-size:26px">${item.sym}</span>
                      <span class="num-code">${item.code}</span>
                    </div>
                  `
                    )
                    .join("")}
                </div>
              </div>
              <div class="ttt-legend">
                <div class="zone-title" style="margin-bottom:4px">🏆 三连奖金对照表</div>
                ${prizeSymbols
                  .slice()
                  .reverse()
                  .map(
                    (p) => `
                  <div class="legend-row" data-win-legend="${winSyms.has(p.sym) ? 1 : 0}">
                    <span>${p.sym}${p.sym}${p.sym}</span>
                    <strong>${formatMoney(p.prize)} <small style="font-weight:600;opacity:0.75">${toChineseCap(p.prize)}</small></strong>
                  </div>
                `
                  )
                  .join("")}
              </div>
            </div>
          `;
        }
      };
    }
  },

  {
    id: "lucky10x",
    name: "十倍幸运数字",
    price: 100,
    jackpot: 4000,
    modeTag: "号码匹配",
    icon: "🔟",
    themeClass: "theme-lucky10x",
    accent: "#3b82f6",
    gradient: "linear-gradient(135deg, #2563eb, #06b6d4)",
    series: "畅销王牌票 · J10-好运十倍",
    tagline: "核对2个中奖号码 · 刮出🔟直接暴击10倍奖金",
    ruleText: "玩法：若「我的号码」与任意「中奖号码」相同，即得下方奖金；若刮出「🔟」标志，直接赢该格奖金的 10 倍！",
    foilTheme: {
      baseStops: ["#dbeafe", "#93c5fd", "#eff6ff", "#8da4c7", "#bfdbfe"],
      watermark: "好运十倍",
      shavingColors: ["#dbeafe", "#93c5fd", "#cbd5e1", "#ffffff"],
      guideInk: "#172554",
      guideSubInk: "rgba(23, 37, 84, 0.74)",
      guideBorder: "rgba(30, 58, 138, 0.44)"
    },
    generate() {
      const allNums = shuffle(Array.from({ length: 35 }, (_, i) => i + 1));
      const winNums = [allNums[0], allNums[1]].sort((a, b) => a - b);
      const nonWinNums = allNums.slice(2);
      const prizePool = [10, 20, 50, 100, 200, 500, 1000, 2000];

      const plan = pickWeighted([
        { hits: 0, tenX: false, w: 63 },
        { hits: 1, amt: 10, tenX: false, w: 23 },
        { hits: 2, amt: 10, tenX: false, w: 8 },
        { hits: 1, amt: 20, tenX: false, w: 4 },
        { hits: 1, amt: 10, tenX: true, w: 1.2 },
        { hits: 1, amt: 50, tenX: false, w: 0.65 },
        { hits: 1, amt: 20, tenX: true, w: 0.12 },
        { hits: 1, amt: 100, tenX: true, w: 0.029 },
        { hits: 1, amt: 200, tenX: true, w: 0.001 }
      ]);

      const slots = [];
      if (plan.tenX) {
        slots.push({
          is10X: true,
          num: null,
          amount: plan.amt,
          winAmount: plan.amt * 10,
          isWin: true,
          refKey: ""
        });
      } else {
        for (let i = 0; i < plan.hits; i++) {
          const matchIdx = randInt(0, 1);
          const matchNum = winNums[matchIdx];
          slots.push({
            is10X: false,
            num: matchNum,
            amount: plan.amt,
            winAmount: plan.amt,
            isWin: true,
            refKey: `wn-${matchIdx}`
          });
        }
      }

      let ptr = 0;
      while (slots.length < 10) {
        const fakeAmt = prizePool[randInt(0, prizePool.length - 1)];
        slots.push({
          is10X: false,
          num: nonWinNums[ptr++],
          amount: fakeAmt,
          winAmount: 0,
          isWin: false,
          refKey: ""
        });
      }

      const finalSlots = shuffle(slots);
      const totalWin = finalSlots.reduce((s, item) => s + item.winAmount, 0);

      let summary = "没有匹配到中奖号码，再试一张冲击 10 倍暴击！";
      if (totalWin > 0) {
        summary = plan.tenX
          ? `惊喜刮出「🔟 10倍暴击」，单格翻十倍拿下 ${formatMoney(totalWin)}！`
          : `幸运命中中奖号码，共赢取 ${formatMoney(totalWin)}！`;
      }

      return {
        totalWin: prizeCoins(totalWin),
        summary,
        renderHTML() {
          return `
            <div class="zone-box" style="margin-bottom:8px">
              <div class="zone-title">🎯 中奖号码（标准比对区）</div>
              <div class="winning-nums-bar">
                ${winNums
                  .map(
                    (n, i) => `
                  <div class="win-num-badge" data-foil-spot="1" data-ref-id="wn-${i}">
                    <div style="line-height:1.05;text-align:center">
                      <div>${pad2(n)}</div>
                      <span class="num-code" style="color:#78350f;font-size:8px">${numVerifyCode(n)}</span>
                    </div>
                  </div>`
                  )
                  .join("")}
              </div>
            </div>
            <div class="zone-box">
              <div class="zone-title">🔢 我的号码（共10次中奖机会 · 🔟翻10倍）</div>
              <div class="grid-5col">
                ${finalSlots
                  .map((s) =>
                    s.is10X
                      ? `<div class="prize-cell" data-foil-spot="1" data-cell-kind="num-match" data-win="1" data-instant-win="1">
                          <span class="cell-symbol">🔟</span>
                          <span class="cell-amount">${formatMoney(s.amount)}×10</span>
                          <span class="cn-cap">拾倍 ${toChineseCap(s.amount * 10)}</span>
                        </div>`
                      : `<div class="prize-cell" data-foil-spot="1" data-cell-kind="num-match" data-win="${s.isWin ? 1 : 0}" data-need-ref="${s.refKey}">
                          <span class="cell-number">${pad2(s.num)}</span>
                          <span class="num-code">${numVerifyCode(s.num)}</span>
                          <span class="cell-amount">${formatMoney(s.amount)}</span>
                          <span class="cn-cap">${toChineseCap(s.amount)}</span>
                        </div>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        }
      };
    }
  },

  {
    id: "goldminer",
    name: "黄金矿工寻宝",
    price: 200,
    jackpot: 4800,
    modeTag: "双区寻宝",
    icon: "💎",
    themeClass: "theme-goldminer",
    accent: "#10b981",
    gradient: "linear-gradient(135deg, #059669, #eab308)",
    series: "双区复合票 · J20-深井探秘",
    tagline: `刮出💎即得奖金 · 集齐3把⛏️赢${formatMoney(PICKAXE_BONUS)} · 含幸运附加区`,
    legacyRuleText: "玩法一：寻宝区刮出「💎」即得下方奖金；集齐 3 把「⛏️」额外得 500 币！玩法二：右侧附加区刮出金额即得！",
    ruleText: `玩法一：寻宝区刮出「💎」即得下方奖金；集齐 3 把「⛏️」额外得 ${formatMoney(PICKAXE_BONUS)}！玩法二：右侧附加区刮出金额即得！`,
    foilTheme: {
      baseStops: ["#a7f3d0", "#6ee7b7", "#fef08a", "#34d399", "#fde68a"],
      watermark: "黄金寻宝",
      shavingColors: ["#a7f3d0", "#fde68a", "#6ee7b7", "#ffffff"],
      guideInk: "#064e3b",
      guideSubInk: "rgba(6, 78, 59, 0.76)",
      guideBorder: "rgba(6, 95, 70, 0.45)"
    },
    generate() {
      const dudIcons = ["🪨", "🧱", "🕯️", "🧭", "🪵", "⚙️"];
      const amounts = [20, 40, 100, 200, 500, 2000, 2400];

      const plan = pickWeighted([
        { diamonds: [], pickaxes: 2, bonus: 0, w: 61 },
        { diamonds: [20], pickaxes: 1, bonus: 0, w: 22 },
        { diamonds: [], pickaxes: 2, bonus: 20, w: 10 },
        { diamonds: [20], pickaxes: 2, bonus: 20, w: 4 },
        { diamonds: [40, 20], pickaxes: 1, bonus: 0, w: 2 },
        { diamonds: [100], pickaxes: 2, bonus: 50, w: 0.75 },
        { diamonds: [], pickaxes: 3, bonus: 0, w: 0.2 },
        { diamonds: [200], pickaxes: 3, bonus: 100, w: 0.044 },
        { diamonds: [2000], pickaxes: 2, bonus: 200, w: 0.005 },
        { diamonds: [2400], pickaxes: 1, bonus: 0, w: 0.001 }
      ]);

      const cells = [];
      plan.diamonds.forEach((amt) => {
        cells.push({ icon: "💎", amount: amt, kind: "diamond", isWin: true });
      });

      const pickWin = plan.pickaxes >= 3;
      for (let i = 0; i < plan.pickaxes; i++) {
        cells.push({ icon: "⛏️", amount: null, kind: "pickaxe", isWin: pickWin });
      }

      while (cells.length < 12) {
        cells.push({
          icon: dudIcons[randInt(0, dudIcons.length - 1)],
          amount: amounts[randInt(0, amounts.length - 1)],
          kind: "dud",
          isWin: false
        });
      }

      const finalCells = shuffle(cells);
      const diamondSum = plan.diamonds.reduce((a, b) => a + b, 0);
      const pickBonus = pickWin ? PICKAXE_BONUS : 0;
      const totalWin = diamondSum + pickBonus + plan.bonus;

      const parts = [];
      if (diamondSum > 0) parts.push(`挖出宝石赢 ${formatMoney(diamondSum)}`);
      if (pickBonus > 0) parts.push(`集齐3把金镐解锁 ${formatMoney(PICKAXE_BONUS)} 矿脉大奖`);
      if (plan.bonus > 0) parts.push(`附加区喜中 ${formatMoney(plan.bonus)}`);
      const summary = parts.length > 0 ? parts.join(" + ") + "！" : "本层矿洞只挖到了普通矿石，换个矿点继续挖！";

      return {
        totalWin: prizeCoins(totalWin),
        summary,
        renderHTML() {
          return `
            <div class="dual-zones">
              <div class="zone-box">
                <div class="zone-title">⛏️ 玩法一：矿洞寻宝（💎即中 · 3×⛏️得${formatMoney(PICKAXE_BONUS)}）</div>
                <div class="grid-4col">
                  ${finalCells
                    .map((c) =>
                      c.kind === "pickaxe"
                        ? `<div class="prize-cell" data-foil-spot="1" data-cell-kind="mine" data-win="${c.isWin ? 1 : 0}" data-win-group="${c.isWin ? "pickaxe-3" : ""}" style="min-height:62px;padding:6px 4px">
                            <span class="cell-symbol">⛏️</span>
                            <span class="cell-amount">集3赢${formatMoney(PICKAXE_BONUS)}</span>
                            <span class="cn-cap">金镐印记</span>
                          </div>`
                        : `<div class="prize-cell" data-foil-spot="1" data-cell-kind="mine" data-win="${c.isWin ? 1 : 0}" data-instant-win="${c.kind === "diamond" ? 1 : 0}" style="min-height:62px;padding:6px 4px">
                            <span class="cell-symbol">${c.icon}</span>
                            <span class="cell-amount">${formatMoney(c.amount)}</span>
                            <span class="cn-cap">${toChineseCap(c.amount)}</span>
                          </div>`
                    )
                    .join("")}
                </div>
              </div>
              <div class="zone-box" style="display:flex;flex-direction:column">
                <div class="zone-title">🎁 玩法二：附加奖</div>
                <div class="bonus-big-spot prize-cell" data-foil-spot="1" data-bonus-icon="🎁" data-bonus-title="惊喜附加奖" data-win="${plan.bonus > 0 ? 1 : 0}" data-instant-win="${plan.bonus > 0 ? 1 : 0}" style="flex:1">
                  ${
                    plan.bonus > 0
                      ? `<span class="cell-symbol" style="font-size:32px">🎁</span>
                         <span class="cell-amount" style="font-size:20px">${formatMoney(plan.bonus)}</span>
                         <span class="cn-cap">${toChineseCap(plan.bonus)}</span>`
                      : `<span class="cell-symbol" style="font-size:28px">🪨</span>
                         <span class="cell-amount">谢谢参与</span>
                         <span class="cn-cap">再接再厉</span>`
                  }
                </div>
              </div>
            </div>
          `;
        }
      };
    }
  },

  {
    id: "doublejoy",
    name: "鸿运喜相逢",
    price: 300,
    jackpot: 6000,
    modeTag: "国潮双喜",
    icon: "囍",
    themeClass: "theme-doublejoy",
    accent: "#dc2626",
    gradient: "linear-gradient(135deg, #dc2626, #f59e0b)",
    series: "国潮人气王 · J30-喜相逢",
    tagline: "刮出「喜」得对应奖 · 刮出「囍」奖金直接翻2倍",
    ruleText: "玩法：刮开15个喜庆图章，若出现「喜」字即中下方奖金；若出现「囍」字即中下方奖金的 2 倍！兼中兼得！",
    foilTheme: {
      baseStops: ["#fde68a", "#f59e0b", "#fef3c7", "#d97706", "#fcd34d"],
      watermark: "喜相逢 · 吉祥如意",
      shavingColors: ["#fde68a", "#fbbf24", "#fca5a5", "#fffbeb"],
      guideInk: "#7f1d1d",
      guideSubInk: "rgba(127, 29, 29, 0.76)",
      guideBorder: "rgba(153, 27, 27, 0.45)"
    },
    generate() {
      const auspiciousWords = ["如意", "安康", "纳福", "吉祥", "顺遂", "团圆", "锦绣", "长乐", "鸿运", "呈祥"];
      const fakeAmounts = [30, 50, 100, 200, 500, 1000, 3000];

      const plan = pickWeighted([
        { singles: [], doubles: [], w: 57 },
        { singles: [30], doubles: [], w: 26 },
        { singles: [30, 30], doubles: [], w: 9 },
        { singles: [], doubles: [30], w: 5 },
        { singles: [50], doubles: [30], w: 2 },
        { singles: [], doubles: [50], w: 0.7 },
        { singles: [100], doubles: [50], w: 0.23 },
        { singles: [], doubles: [200], w: 0.065 },
        { singles: [500], doubles: [500], w: 0.004 },
        { singles: [3000], doubles: [], w: 0.001 }
      ]);

      const slots = [];
      plan.singles.forEach((amt) => {
        slots.push({ kind: "xi", amount: amt, winAmt: amt, isWin: true });
      });
      plan.doubles.forEach((amt) => {
        slots.push({ kind: "shuangxi", amount: amt, winAmt: amt * 2, isWin: true });
      });

      while (slots.length < 15) {
        slots.push({
          kind: "word",
          word: auspiciousWords[randInt(0, auspiciousWords.length - 1)],
          amount: fakeAmounts[randInt(0, fakeAmounts.length - 1)],
          winAmt: 0,
          isWin: false
        });
      }

      const finalSlots = shuffle(slots);
      const totalWin = finalSlots.reduce((s, x) => s + x.winAmt, 0);

      const parts = [];
      if (plan.singles.length) parts.push(`刮出${plan.singles.length}个「喜」字`);
      if (plan.doubles.length) parts.push(`刮出${plan.doubles.length}个「囍」双倍暴击`);
      const summary =
        totalWin > 0
          ? `${parts.join(" + ")}，喜上眉梢共赢 ${formatMoney(totalWin)}！`
          : "满纸吉言祝福，下一张定能喜相逢！";

      return {
        totalWin: prizeCoins(totalWin),
        summary,
        renderHTML() {
          return `
            <div class="zone-box">
              <div class="zone-title">🏮 喜相逢奖区（「喜」得原奖 · 「囍」得双倍奖金）</div>
              <div class="grid-5col">
                ${finalSlots
                  .map((s) => {
                    if (s.kind === "xi") {
                      return `
                        <div class="prize-cell" data-foil-spot="1" data-cell-kind="joy" data-win="1" data-instant-win="1" style="min-height:66px;padding:6px 4px">
                          <span class="joy-single">喜</span>
                          <span class="cell-amount">${formatMoney(s.amount)}</span>
                          <span class="cn-cap">${toChineseCap(s.amount)}</span>
                        </div>`;
                    }
                    if (s.kind === "shuangxi") {
                      return `
                        <div class="prize-cell" data-foil-spot="1" data-cell-kind="joy" data-win="1" data-instant-win="1" style="min-height:66px;padding:6px 4px">
                          <span class="joy-double">囍</span>
                          <span class="cell-amount">${formatMoney(s.amount)}×2</span>
                          <span class="cn-cap">双喜 ${toChineseCap(s.amount * 2)}</span>
                        </div>`;
                    }
                    return `
                      <div class="prize-cell" data-foil-spot="1" data-cell-kind="joy" data-win="0" style="min-height:66px;padding:6px 4px">
                        <span class="cell-symbol" style="font-size:17px;color:#57534e">${s.word}</span>
                        <span class="cell-amount">${formatMoney(s.amount)}</span>
                        <span class="cn-cap">${toChineseCap(s.amount)}</span>
                      </div>`;
                  })
                  .join("")}
              </div>
            </div>
          `;
        }
      };
    }
  },

  {
    id: "millionaire",
    name: "至尊黑金",
    price: 500,
    jackpot: 10000,
    modeTag: "豪华三区",
    icon: "👑",
    themeClass: "theme-millionaire",
    accent: "#fbbf24",
    gradient: "linear-gradient(135deg, #27272a, #ca8a04)",
    series: "典藏黑金VIP · J50-黑金",
    tagline: "点数PK + 号码匹配(👑20倍) + 至尊彩金箱",
    ruleText: "一区：我的点数 > 庄家点数即赢该局奖；二区：匹配中奖号码得奖，刮出👑翻20倍；三区：刮出💰钱袋即得彩金！",
    foilTheme: {
      baseStops: ["#3f382f", "#c9a227", "#2b251f", "#e8d284", "#6e5520"],
      watermark: "VIP BLACK GOLD",
      shavingColors: ["#fde68a", "#d4af37", "#52525b", "#fef9c3"],
      guideInk: "#fef3c7",
      guideSubInk: "rgba(254, 243, 199, 0.85)",
      guideBorder: "rgba(253, 224, 71, 0.58)",
      isDarkFoil: true
    },
    generate() {
      const cardNames = { 6: "6", 7: "7", 8: "8", 9: "9", 10: "10", 11: "J", 12: "Q", 13: "K", 14: "A" };
      const plan = pickWeighted([
        { pkWin: 0, matchWin: 0, crownBase: 0, chestWin: 0, w: 58 },
        { pkWin: 50, matchWin: 0, crownBase: 0, chestWin: 0, w: 23 },
        { pkWin: 0, matchWin: 0, crownBase: 0, chestWin: 50, w: 10 },
        { pkWin: 50, matchWin: 50, crownBase: 0, chestWin: 0, w: 6 },
        { pkWin: 0, matchWin: 100, crownBase: 0, chestWin: 50, w: 2 },
        { pkWin: 100, matchWin: 100, crownBase: 0, chestWin: 100, w: 0.8 },
        { pkWin: 0, matchWin: 0, crownBase: 50, chestWin: 0, w: 0.17 },
        { pkWin: 200, matchWin: 0, crownBase: 100, chestWin: 200, w: 0.025 },
        { pkWin: 500, matchWin: 0, crownBase: 500, chestWin: 500, w: 0.004 },
        { pkWin: 0, matchWin: 5000, crownBase: 0, chestWin: 0, w: 0.001 }
      ]);

      const pkRows = [];
      const pkWinIdx = plan.pkWin > 0 ? randInt(0, 2) : -1;
      for (let i = 0; i < 3; i++) {
        if (i === pkWinIdx) {
          const dealer = randInt(6, 12);
          const mine = randInt(dealer + 1, 14);
          pkRows.push({ mine: cardNames[mine], dealer: cardNames[dealer], prize: plan.pkWin, isWin: true });
        } else {
          const dealer = randInt(8, 14);
          const mine = randInt(6, dealer);
          const fakePrize = [50, 100, 500, 5000][randInt(0, 3)];
          pkRows.push({ mine: cardNames[mine], dealer: cardNames[dealer], prize: fakePrize, isWin: false });
        }
      }

      const numPool = shuffle(Array.from({ length: 49 }, (_, i) => i + 1));
      const winNums = numPool.slice(0, 3).sort((a, b) => a - b);
      const restNums = numPool.slice(3);
      const matchSlots = [];

      if (plan.crownBase > 0) {
        matchSlots.push({ isCrown: true, num: null, amount: plan.crownBase, isWin: true, refKey: "" });
      }
      if (plan.matchWin > 0) {
        const mIdx = randInt(0, 2);
        matchSlots.push({
          isCrown: false,
          num: winNums[mIdx],
          amount: plan.matchWin,
          isWin: true,
          refKey: `vip-wn-${mIdx}`
        });
      }
      let rPtr = 0;
      const highPool = [50, 100, 200, 500, 1000, 2000, 5000];
      while (matchSlots.length < 8) {
        matchSlots.push({
          isCrown: false,
          num: restNums[rPtr++],
          amount: highPool[randInt(0, highPool.length - 1)],
          isWin: false,
          refKey: ""
        });
      }
      const finalMatchSlots = shuffle(matchSlots);

      const totalWin = plan.pkWin + plan.matchWin + plan.crownBase * 20 + plan.chestWin;
      const hitDesc = [];
      if (plan.pkWin > 0) hitDesc.push(`PK获胜 ${formatMoney(plan.pkWin)}`);
      if (plan.matchWin > 0) hitDesc.push(`号码匹配 ${formatMoney(plan.matchWin)}`);
      if (plan.crownBase > 0) hitDesc.push(`👑20倍皇冠暴击 ${formatMoney(plan.crownBase * 20)}`);
      if (plan.chestWin > 0) hitDesc.push(`至尊钱袋 ${formatMoney(plan.chestWin)}`);

      return {
        totalWin: prizeCoins(totalWin),
        summary: hitDesc.length > 0 ? hitDesc.join(" + ") + "！" : "这张至尊黑金未中奖。",
        renderHTML() {
          return `
            <div class="dual-zones" style="margin-bottom:8px">
              <div class="zone-box">
                <div class="zone-title">⚔️ 一区：皇家点数PK（我 > 庄即赢）</div>
                <div class="pk-list">
                  ${pkRows
                    .map(
                      (r) => `
                    <div class="pk-row" data-foil-spot="1" data-win="${r.isWin ? 1 : 0}" data-instant-win="${r.isWin ? 1 : 0}">
                      <span>我: <b>${r.mine}</b></span>
                      <span class="pk-vs">VS</span>
                      <span>庄: <b>${r.dealer}</b></span>
                      <span style="color:#9a3412">${formatMoney(r.prize)}</span>
                    </div>
                  `
                    )
                    .join("")}
                </div>
              </div>
              <div class="zone-box" style="display:flex;flex-direction:column">
                <div class="zone-title">💼 三区：至尊彩金箱</div>
                <div class="bonus-big-spot prize-cell" data-foil-spot="1" data-bonus-icon="💼" data-bonus-title="至尊彩金箱" data-win="${plan.chestWin > 0 ? 1 : 0}" data-instant-win="${plan.chestWin > 0 ? 1 : 0}" style="flex:1;min-height:110px">
                  ${
                    plan.chestWin > 0
                      ? `<span class="cell-symbol" style="font-size:30px">💰</span>
                         <span class="cell-amount" style="font-size:19px">${formatMoney(plan.chestWin)}</span>
                         <span class="cn-cap">${toChineseCap(plan.chestWin)}</span>`
                      : `<span class="cell-symbol" style="font-size:26px">🎩</span>
                         <span class="cell-amount">再接再厉</span>
                         <span class="cn-cap">谢谢参与</span>`
                  }
                </div>
              </div>
            </div>
            <div class="zone-box">
              <div class="zone-title">👑 二区：至尊号码匹配（刮出👑直翻20倍）</div>
              <div class="winning-nums-bar" style="margin-bottom:8px;gap:10px">
                ${winNums
                  .map(
                    (n, idx) =>
                      `<div class="win-num-pill" data-foil-spot="1" data-ref-id="vip-wn-${idx}">${pad2(n)} <small style="font-size:9px;opacity:0.75;margin-left:2px">${numVerifyCode(n)}</small></div>`
                  )
                  .join("")}
              </div>
              <div class="grid-4col">
                ${finalMatchSlots
                  .map((s) =>
                    s.isCrown
                      ? `<div class="prize-cell" data-foil-spot="1" data-cell-kind="num-match" data-win="1" data-instant-win="1" style="min-height:58px;padding:6px">
                          <span class="cell-symbol">👑 20X</span>
                          <span class="cell-amount">${formatMoney(s.amount)}×20</span>
                          <span class="cn-cap">贰拾倍</span>
                        </div>`
                      : `<div class="prize-cell" data-foil-spot="1" data-cell-kind="num-match" data-win="${s.isWin ? 1 : 0}" data-need-ref="${s.refKey}" style="min-height:58px;padding:6px">
                          <span class="cell-number">${pad2(s.num)}</span>
                          <span class="num-code">${numVerifyCode(s.num)}</span>
                          <span class="cell-amount">${formatMoney(s.amount)}</span>
                          <span class="cn-cap">${toChineseCap(s.amount)}</span>
                        </div>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        }
      };
    }
  },
  {
    id: "frost-seven",
    name: "霜火七号",
    price: 20,
    jackpot: 10000,
    modeTag: "20 格 · 最高三倍",
    icon: "❄",
    accent: "#79bdcf",
    ruleText: "刮出 7 得该格金额，77 得两倍，777 得三倍。各中奖格的奖金相加。",
    foilTheme: {
      baseStops: ["#27364b","#657b91","#344356","#8da5b6","#263244"],
      shavingColors: ["#ccdbe0","#abcfdf","#4b637c","#e9f9fe"],
      guideInk: "#eaf9ff",
      guideBorder: "#a2c7d8",
      isDarkFoil: true
    },
    generate() {
      const { hits } = pickWeighted([
        { w:62, hits:[] },
        { w:22, hits:[[1,20]] },
        { w:10, hits:[[2,20]] },
        { w:4, hits:[[1,20],[3,20]] },
        { w:1.5, hits:[[2,50],[3,20]] },
        { w:.42, hits:[[3,100]] },
        { w:.07, hits:[[2,500]] },
        { w:.01, hits:[[1,10000]] }
      ]);
      const misses = ["❖","✧","◈","♧","✦","❅"];
      const amounts = [20,50,100,300,500,1000,10000];
      const totalWin = hits.reduce((sum,[mult,amount]) => sum+mult*amount,0);
      const cells = shuffle([
        ...hits.map(([mult,amount]) => ({ icon:"7".repeat(mult), mult, amount })),
        ...Array.from({length:20-hits.length}, () => ({
          icon:misses[randInt(0,misses.length-1)], mult:0,
          amount:amounts[randInt(0,amounts.length-1)]
        }))
      ]);
      return {
        totalWin,
        summary: hits.length ? `霜火七号 · ${hits.length} 格中奖，合计 ${totalWin} 币` : "这张霜火七号未中奖。",
        renderHTML() {
          return `<article class="frost-ticket" aria-label="霜火七号">
            <header class="frost-hero">
              <div><small>✦ 星光即开票</small><strong>霜火七号</strong><span>FROST SEVEN</span></div>
            </header>
            <div class="frost-band"><span>20 格刮奖</span><b>最高 10,000 币</b><span>票价 20 币</span></div>
            <div class="frost-grid">${cells.map(({icon,mult,amount}) =>
              `<div class="frost-cell" data-foil-spot="1" data-cell-kind="frost" data-win="${Number(Boolean(mult))}" data-instant-win="${Number(Boolean(mult))}">
                <b>${icon}</b><span>${amount.toLocaleString("zh-CN")}</span>
              </div>`).join("")}</div>
            <div class="frost-foot"><span>7 ×1　77 ×2　777 ×3</span><span>限游戏厅代币</span></div>
          </article>`;
        }
      };
    }
  }
];
