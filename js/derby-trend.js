/**
 * 《黄金皇家赛马机》彩票店风格走势图统计引擎与 3D 挂图高清 Canvas 绘制器（零 DOM 依赖）
 *
 * 复刻实体福彩/体彩店墙面与立式走势图看板：
 * - 期号、1~6 号马分布网格（冠军实心彩球 + 红色折线连线、亚军蓝环角标、未出期数灰色实时遗漏）
 * - 连赢组合、冠亚和值、跨度、冠军单双/大小、双倍场/黑马场特标
 * - 底部 4 大统计汇总行：出现次数、当前遗漏、最大遗漏、最大连出
 * - 热门马、最冷遗漏马与最热连赢 Top 4 速览
 */

import { DERBY_HORSES, DERBY_HISTORY_LIMIT } from './horse-derby.js';

// 彩票店纸面高对比马号彩球色（白纸底上清晰不刺眼）
export const TREND_HORSE_PALETTE = Object.freeze([
  '#dc2626', // 1号 赤焰红
  '#2563eb', // 2号 苍蓝
  '#059669', // 3号 翡翠绿
  '#7c3aed', // 4号 紫电
  '#d97706', // 5号 琥珀金
  '#db2777', // 6号 玫瑰黑马
]);

/**
 * 分析赛马历史记录（入参为最新在前的 history 数组），输出从旧到新排列的完整彩票店走势表数据
 */
export function analyzeDerbyTrend(history = [], limit = DERBY_HISTORY_LIMIT) {
  const valid = Array.isArray(history)
    ? history
        .filter(
          (e) =>
            e &&
            Number.isInteger(e.first) &&
            Number.isInteger(e.second) &&
            e.first >= 1 &&
            e.first <= 6 &&
            e.second >= 1 &&
            e.second <= 6
        )
        .slice(0, Math.max(1, limit))
    : [];

  // 彩票店走势图标准顺序：从旧到新（由上至下），最新一期在最底行
  const chronological = [...valid].reverse();

  const runningMiss = [0, 0, 0, 0, 0, 0];
  const runningStreak = [0, 0, 0, 0, 0, 0];
  const wins = [0, 0, 0, 0, 0, 0];
  const top2 = [0, 0, 0, 0, 0, 0];
  const maxMiss = [0, 0, 0, 0, 0, 0];
  const maxStreak = [0, 0, 0, 0, 0, 0];
  const missSumOnHit = [0, 0, 0, 0, 0, 0];
  const missIntervals = [0, 0, 0, 0, 0, 0];
  const lastHitIndex = [-1, -1, -1, -1, -1, -1];
  const quinellaCounts = new Map();

  let oddCount = 0;
  let evenCount = 0;
  let smallCount = 0;
  let bigCount = 0;
  let doubleCount = 0;
  let darkCount = 0;

  const rows = [];
  let prevFirst = null;

  for (let rowIdx = 0; rowIdx < chronological.length; rowIdx++) {
    const item = chronological[rowIdx];
    const f = item.first;
    const s = item.second;
    const rowMisses = [0, 0, 0, 0, 0, 0];

    for (let h = 1; h <= 6; h++) {
      const idx = h - 1;
      if (h === f) {
        if (runningMiss[idx] > 0) {
          missSumOnHit[idx] += runningMiss[idx];
          missIntervals[idx]++;
        }
        wins[idx]++;
        top2[idx]++;
        runningMiss[idx] = 0;
        runningStreak[idx]++;
        if (runningStreak[idx] > maxStreak[idx]) maxStreak[idx] = runningStreak[idx];
        lastHitIndex[idx] = rowIdx;
        rowMisses[idx] = 0;
      } else {
        if (h === s) top2[idx]++;
        runningMiss[idx]++;
        runningStreak[idx] = 0;
        if (runningMiss[idx] > maxMiss[idx]) maxMiss[idx] = runningMiss[idx];
        rowMisses[idx] = runningMiss[idx];
      }
    }

    const qKey = item.quinella || (f < s ? `${f}-${s}` : `${s}-${f}`);
    quinellaCounts.set(qKey, (quinellaCounts.get(qKey) || 0) + 1);

    const parity = f % 2 === 1 ? '单' : '双';
    const size = f <= 3 ? '小' : '大';
    if (parity === '单') oddCount++;
    else evenCount++;
    if (size === '小') smallCount++;
    else bigCount++;
    if (item.special === 'double') doubleCount++;
    else if (item.special === 'dark') darkCount++;

    rows.push({
      roundId: item.roundId,
      first: f,
      second: s,
      third: item.third ?? null,
      quinella: qKey,
      winOdds: item.winOdds ?? 0,
      quinellaOdds: item.quinellaOdds ?? 0,
      special: item.special || 'normal',
      sum: f + s,
      span: Math.abs(f - s),
      parity,
      size,
      isRepeat: prevFirst === f,
      misses: rowMisses,
    });
    prevFirst = f;
  }

  const total = rows.length;
  const horseStats = DERBY_HORSES.map((horse, idx) => {
    const avgMiss =
      wins[idx] > 0
        ? Math.round(((total - wins[idx]) / Math.max(1, wins[idx])) * 10) / 10
        : total;
    return {
      id: horse.id,
      name: horse.name,
      color: horse.color,
      paperColor: TREND_HORSE_PALETTE[idx],
      wins: wins[idx],
      top2: top2[idx],
      currentMiss: runningMiss[idx],
      maxMiss: maxMiss[idx],
      maxStreak: maxStreak[idx],
      avgMiss,
      lastHitIndex: lastHitIndex[idx],
    };
  });

  // 选出最热马（冠军最多，平票取最近刚出的）与最冷马（当前遗漏最长，平票取历史冠军最少的）
  let hotHorse = null;
  let coldHorse = null;
  if (total > 0) {
    hotHorse = [...horseStats].sort((a, b) => b.wins - a.wins || b.lastHitIndex - a.lastHitIndex || a.id - b.id)[0];
    coldHorse = [...horseStats].sort((a, b) => b.currentMiss - a.currentMiss || a.wins - b.wins || a.id - b.id)[0];
  }

  const topQuinellas = [...quinellaCounts.entries()]
    .map(([pair, count]) => ({ pair, count }))
    .sort((a, b) => b.count - a.count || a.pair.localeCompare(b.pair))
    .slice(0, 4);

  return {
    total,
    rows,
    horseStats,
    hotHorse,
    coldHorse,
    topQuinellas,
    parityCounts: { odd: oddCount, even: evenCount },
    sizeCounts: { small: smallCount, big: bigCount },
    doubleCount,
    darkCount,
  };
}

/**
 * 在 3D 实体立式看板 Canvas 上绘制经典彩票店风格《皇家赛马开奖走势图》
 * 设计尺寸基准：1024 × 1120（按实际画布宽高自动缩放适配）
 */
export function paintDerbyTrendBoard(ctx, w, h, history = [], meta = {}) {
  const trend = analyzeDerbyTrend(history, 16); // 实体大牌展示最近 16 期，大字超清晰
  const rows = trend.rows;

  // 1. 经典彩票店米白走势纸底色
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, w, h);

  // 外圈红金双描边
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, w - 28, h - 28);

  // 2. 顶部彩票店正红金字门头
  const headerH = 112;
  const headerGrad = ctx.createLinearGradient(0, 16, 0, headerH + 16);
  headerGrad.addColorStop(0, '#991b1b');
  headerGrad.addColorStop(0.55, '#dc2626');
  headerGrad.addColorStop(1, '#7f1d1d');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(16, 16, w - 32, headerH);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef08a';
  ctx.font = '900 44px "Microsoft YaHei", sans-serif';
  ctx.fillText('🏆 皇家赛马开奖走势图', 38, 58);

  ctx.fillStyle = '#fee2e2';
  ctx.font = '700 22px "Microsoft YaHei", sans-serif';
  const roundLabel = meta.roundId ? `当前第 #${meta.roundId} 场` : '实时同步更新';
  const phaseLabel =
    meta.phase === 'idle'
      ? '· 休眠待机中'
      : meta.phase === 'racing'
        ? '· 跑马冲刺中'
        : meta.phase === 'result'
          ? '· 刚开出新奖'
          : '· 开放押注中';
  ctx.fillText(`${roundLabel} ${phaseLabel}  |  近 ${trend.total} 期分布`, 40, 102);

  // 右上角彩票店标志圆章
  ctx.save();
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.roundRect?.(w - 224, 34, 188, 74, 12);
  if (!ctx.roundRect) ctx.rect(w - 224, 34, 188, 74);
  ctx.fill();
  ctx.fillStyle = '#991b1b';
  ctx.textAlign = 'center';
  ctx.font = '900 24px "Microsoft YaHei", sans-serif';
  ctx.fillText('红球=冠军', w - 130, 56);
  ctx.fillStyle = '#1d4ed8';
  ctx.font = '800 21px "Microsoft YaHei", sans-serif';
  ctx.fillText('蓝圈=亚军', w - 130, 88);
  ctx.restore();

  // 3. 冷热号快捷情报带
  const infoY = headerH + 22;
  const infoH = 48;
  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(16, infoY, w - 32, infoH);
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(16, infoY + infoH);
  ctx.lineTo(w - 16, infoY + infoH);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.font = '800 22px "Microsoft YaHei", sans-serif';
  if (trend.total > 0 && trend.hotHorse && trend.coldHorse) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b91c1c';
    ctx.fillText(`🔥 热马: #${trend.hotHorse.id}${trend.hotHorse.name}(${trend.hotHorse.wins}冠)`, 34, infoY + infoH / 2);

    ctx.fillStyle = '#1d4ed8';
    ctx.fillText(
      `❄️ 冷马: #${trend.coldHorse.id}(遗漏${trend.coldHorse.currentMiss}期)`,
      390,
      infoY + infoH / 2
    );

    const topQ = trend.topQuinellas[0];
    if (topQ) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#7c2d12';
      ctx.fillText(`⚡ 热连赢: ${topQ.pair} (${topQ.count}次)`, w - 34, infoY + infoH / 2);
    }
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#92400e';
    ctx.fillText('首场赛事即将开跑，开奖结果将自动绘制走势折线…', w / 2, infoY + infoH / 2);
  }

  // 4. 网格列定义：期号 | 1 | 2 | 3 | 4 | 5 | 6 | 连赢 | 和 | 跨 | 单双
  const tableX = 24;
  const tableW = w - 48;
  const tableTop = infoY + infoH + 10;
  const colSpecs = [
    { key: 'round', label: '期号', w: 96 },
    { key: 'h1', label: '1', horse: 1, w: 88 },
    { key: 'h2', label: '2', horse: 2, w: 88 },
    { key: 'h3', label: '3', horse: 3, w: 88 },
    { key: 'h4', label: '4', horse: 4, w: 88 },
    { key: 'h5', label: '5', horse: 5, w: 88 },
    { key: 'h6', label: '6', horse: 6, w: 88 },
    { key: 'q', label: '连赢', w: 120 },
    { key: 'sum', label: '和值', w: 78 },
    { key: 'span', label: '跨度', w: 76 },
    { key: 'oe', label: '单双', w: 78 },
  ];
  const rawTotalW = colSpecs.reduce((a, c) => a + c.w, 0);
  const scaleX = tableW / rawTotalW;
  let curX = tableX;
  const cols = colSpecs.map((c) => {
    const cw = c.w * scaleX;
    const out = { ...c, x: curX, w: cw, cx: curX + cw / 2 };
    curX += cw;
    return out;
  });

  // 表头行
  const thH = 52;
  ctx.fillStyle = '#fee2e2';
  ctx.fillRect(tableX, tableTop, tableW, thH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const col of cols) {
    if (col.horse) {
      // 彩色圆形马号标
      ctx.fillStyle = TREND_HORSE_PALETTE[col.horse - 1];
      ctx.beginPath();
      ctx.arc(col.cx, tableTop + thH / 2, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 24px monospace';
      ctx.fillText(col.label, col.cx, tableTop + thH / 2 + 1);
    } else {
      ctx.fillStyle = '#7f1d1d';
      ctx.font = '900 22px "Microsoft YaHei", sans-serif';
      ctx.fillText(col.label, col.cx, tableTop + thH / 2 + 1);
    }
  }

  // 数据区（固定 16 行槽位 + 底部 4 行统计）
  const maxVisibleRows = 16;
  const footerNoteH = 44;
  const summaryRows = 4;
  const summaryRowH = 38;
  const summaryTop = h - footerNoteH - 18 - summaryRows * summaryRowH;
  const bodyTop = tableTop + thH;
  const bodyH = summaryTop - bodyTop - 6;
  const rowH = bodyH / maxVisibleRows;

  // 背景隔行条纹 + 水平格线（每 5 期加粗红分隔线，彩票店灵魂！）
  for (let r = 0; r < maxVisibleRows; r++) {
    const ry = bodyTop + r * rowH;
    const isLatest = r === rows.length - 1 && rows.length > 0;
    ctx.fillStyle = isLatest ? '#fef9c3' : r % 2 === 0 ? '#fffdf8' : '#f9f2e4';
    ctx.fillRect(tableX, ry, tableW, rowH);

    // 淡灰横线 / 每 5 行红粗线
    ctx.strokeStyle = (r + 1) % 5 === 0 ? '#dc2626' : '#e5d5bc';
    ctx.lineWidth = (r + 1) % 5 === 0 ? 2.4 : 1;
    ctx.beginPath();
    ctx.moveTo(tableX, ry + rowH);
    ctx.lineTo(tableX + tableW, ry + rowH);
    ctx.stroke();
  }

  // 垂直格线
  for (let i = 0; i <= cols.length; i++) {
    const vx = i < cols.length ? cols[i].x : tableX + tableW;
    const strong = i === 0 || i === 1 || i === 7 || i === cols.length;
    ctx.strokeStyle = strong ? '#b91c1c' : '#dfc8a8';
    ctx.lineWidth = strong ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(vx, tableTop);
    ctx.lineTo(vx, summaryTop + summaryRows * summaryRowH);
    ctx.stroke();
  }

  // 先画冠军红色折线（压在圆球下方）
  if (rows.length >= 2) {
    ctx.save();
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    rows.forEach((row, rIdx) => {
      const col = cols[row.first]; // cols[1..6] 对应 1..6 号马
      const cy = bodyTop + (rIdx + 0.5) * rowH;
      if (rIdx === 0) ctx.moveTo(col.cx, cy);
      else ctx.lineTo(col.cx, cy);
    });
    ctx.stroke();
    ctx.restore();
  }

  // 再画每行期号、遗漏数、亚军蓝圈、冠军实心球与右侧辅助形态
  const ballR = Math.min(17.5, rowH * 0.41);
  rows.forEach((row, rIdx) => {
    const cy = bodyTop + (rIdx + 0.5) * rowH;

    // 期号
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#57534e';
    ctx.font = '800 20px monospace';
    ctx.fillText(`#${String(row.roundId).padStart(3, '0')}`, cols[0].cx, cy);

    // 1~6 号马分布格
    for (let hNum = 1; hNum <= 6; hNum++) {
      const col = cols[hNum];
      if (row.first === hNum) {
        // 冠军实心圆球（带金白描边）
        ctx.fillStyle = TREND_HORSE_PALETTE[hNum - 1];
        ctx.beginPath();
        ctx.arc(col.cx, cy, ballR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '900 22px monospace';
        ctx.fillText(String(hNum), col.cx, cy + 1);
      } else if (row.second === hNum) {
        // 亚军靛蓝环圈 + 小数字
        ctx.fillStyle = '#dbeafe';
        ctx.beginPath();
        ctx.arc(col.cx, cy, ballR * 0.86, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2.8;
        ctx.stroke();

        ctx.fillStyle = '#1e3a8a';
        ctx.font = '900 18px "Microsoft YaHei", sans-serif';
        ctx.fillText(`${hNum}亚`, col.cx, cy + 1);
      } else {
        // 未中奖显示灰色实时遗漏数
        const miss = row.misses[hNum - 1];
        ctx.fillStyle = miss >= 8 ? '#b45309' : '#a8a29e';
        ctx.font = miss >= 8 ? '800 19px monospace' : '600 18px monospace';
        ctx.fillText(String(miss), col.cx, cy + 1);
      }
    }

    // 连赢组合（含双倍/黑马角标）
    const spBadge = row.special === 'double' ? '×2' : row.special === 'dark' ? '★' : '';
    ctx.fillStyle = row.special === 'double' ? '#b45309' : row.special === 'dark' ? '#be185d' : '#1f2937';
    ctx.font = '900 21px monospace';
    ctx.fillText(`${row.quinella}${spBadge}`, cols[7].cx, cy + 1);

    // 冠亚和值
    ctx.fillStyle = '#334155';
    ctx.font = '800 20px monospace';
    ctx.fillText(String(row.sum), cols[8].cx, cy + 1);

    // 跨度
    ctx.fillStyle = '#475569';
    ctx.font = '700 20px monospace';
    ctx.fillText(String(row.span), cols[9].cx, cy + 1);

    // 单双
    ctx.fillStyle = row.parity === '单' ? '#dc2626' : '#2563eb';
    ctx.font = '900 21px "Microsoft YaHei", sans-serif';
    ctx.fillText(row.parity, cols[10].cx, cy + 1);
  });

  // 5. 底部四大彩票店统计汇总行
  const statDefs = [
    { label: '出现次', key: 'wins', bg: '#fef2f2', fg: '#991b1b' },
    { label: '现遗漏', key: 'currentMiss', bg: '#eff6ff', fg: '#1d4ed8' },
    { label: '最大遗', key: 'maxMiss', bg: '#fffbeb', fg: '#b45309' },
    { label: '最大连', key: 'maxStreak', bg: '#f0fdf4', fg: '#15803d' },
  ];

  const maxCurMiss = trend.horseStats.reduce((m, s) => Math.max(m, s.currentMiss), 0);
  statDefs.forEach((sd, sIdx) => {
    const sy = summaryTop + sIdx * summaryRowH;
    ctx.fillStyle = sd.bg;
    ctx.fillRect(tableX, sy, tableW, summaryRowH);
    ctx.strokeStyle = sIdx === 0 ? '#b91c1c' : '#d6c5ae';
    ctx.lineWidth = sIdx === 0 ? 2.5 : 1;
    ctx.beginPath();
    ctx.moveTo(tableX, sy);
    ctx.lineTo(tableX + tableW, sy);
    ctx.stroke();

    const cy = sy + summaryRowH / 2 + 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = sd.fg;
    ctx.font = '900 20px "Microsoft YaHei", sans-serif';
    ctx.fillText(sd.label, cols[0].cx, cy);

    for (let hNum = 1; hNum <= 6; hNum++) {
      const val = trend.horseStats[hNum - 1][sd.key];
      const highlightCold = sd.key === 'currentMiss' && val > 0 && val === maxCurMiss;
      if (highlightCold) {
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(cols[hNum].x + 2, sy + 2, cols[hNum].w - 4, summaryRowH - 4);
      }
      ctx.fillStyle = highlightCold ? '#b91c1c' : sd.fg;
      ctx.font = highlightCold ? '900 22px monospace' : '800 20px monospace';
      ctx.fillText(String(val), cols[hNum].cx, cy);
    }

    // 右侧四格放综合形态比例
    ctx.fillStyle = '#44403c';
    ctx.font = '700 18px "Microsoft YaHei", sans-serif';
    const rightMid = (cols[7].x + tableX + tableW) / 2;
    if (sIdx === 0) {
      ctx.fillText(`单 ${trend.parityCounts.odd} 期  /  双 ${trend.parityCounts.even} 期`, rightMid, cy);
    } else if (sIdx === 1) {
      ctx.fillText(`小(1-3) ${trend.sizeCounts.small}  /  大(4-6) ${trend.sizeCounts.big}`, rightMid, cy);
    } else if (sIdx === 2) {
      ctx.fillText(`双倍场 ${trend.doubleCount} · 黑马场 ${trend.darkCount}`, rightMid, cy);
    } else {
      const topPairs = trend.topQuinellas.slice(0, 2).map((q) => `${q.pair}(${q.count})`).join('  ');
      ctx.fillText(topPairs ? `热连赢: ${topPairs}` : '热连赢统计中…', rightMid, cy);
    }
  });

  // 6. 底部引导提示条
  const footY = h - footerNoteH - 14;
  ctx.fillStyle = '#7f1d1d';
  ctx.fillRect(16, footY, w - 32, footerNoteH);
  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 21px "Microsoft YaHei", sans-serif';
  ctx.fillText('📊 点击本走势牌查看完整 30 期交互大表 · 走近赛马台按 E 即可下注', w / 2, footY + footerNoteH / 2 + 1);
}
