import { TICKET_TYPES } from './lottery-tickets.js';

const types = new Map(TICKET_TYPES.map(type => [type.id, type]));
export const TICKET_LIMIT = 100;
export const ORDER_LIMIT = 10;
const empty = { nextId: 1, tickets: [], orders: [], receipts: [] };

export function lotteryPocket(account) {
  return (account.lottery ?? empty).tickets.filter(ticket => ticket.stage !== 'tray')
    .map(({ id, type, stage }) => stage === 'scratched' ? { id, type, scratched:true } : { id, type });
}

function inventory(account) {
  const tray = (account.lottery ?? empty).tickets.filter(ticket => ticket.stage === 'tray');
  return { pocket:lotteryPocket(account), tray:tray.length
    ? { order:tray[0].order, ticket:tray[0].type, quantity:tray.length } : null };
}

export function lotteryAction(account, msg) {
  const stored = account.lottery ?? empty;
  const autoCollect = msg.autoCollect === true && ['pocket','buy'].includes(msg.action);
  const data = autoCollect && stored.tickets.some(ticket=>ticket.stage==='tray') ? {
    ...stored, tickets:stored.tickets.map(ticket=>ticket.stage==='tray' ? {...ticket,stage:'pocket'} : ticket)
  } : stored;
  const recovered = data!==stored ? { ...account, lottery:data } : undefined;
  const error = text => ({ reply: { type: 'lottery_error', text } });
  if (msg.action === 'pocket') return { next:recovered, reply: { type:'lottery_pocket', ...inventory(recovered ?? account) } };

  if (msg.action === 'collect') {
    const current = inventory(account);
    if (!current.tray || current.tray.order !== msg.order) return { reply:{ type:'lottery_collected', ...current } };
    const tickets = data.tickets.map(ticket => ticket.stage === 'tray' && ticket.order === msg.order
      ? { ...ticket, stage:'pocket' } : ticket);
    const next = { ...account, lottery:{ ...data, tickets } };
    return { next, reply:{ type:'lottery_collected', ...inventory(next) } };
  }

  if (msg.action === 'buy' || msg.action === 'vend') {
    const type = types.get(msg.ticket);
    const qty = msg.quantity;
    const order = msg.order;
    if (!type || !Number.isInteger(qty) || qty < 1 || qty > ORDER_LIMIT ||
        typeof order !== 'string' || !/^[a-f0-9]{32}$/.test(order)) {
      return error('请选择票种和购买张数。');
    }
    const existing = data.orders.find(saved => saved.order === order);
    if (existing) return { reply: { ...existing, type:'lottery_bought', ...inventory(account) } };
    if (inventory(recovered ?? account).tray) return error('请先取走托盘里的票。');
    if (msg.unitPrice !== type.price) return error('票价已更新，请刷新页面后再购票。');
    if (data.tickets.length + qty > TICKET_LIMIT) return error('票夹已满，请先刮开几张。');
    const cost = qty * type.price;
    if (account.carried < cost) return error('随身代币不足，可到服务台取币。');
    const tickets = Array.from({ length: qty }, (_, i) => {
      const generated = type.generate();
      return { ...(msg.action === 'vend' ? { stage:'tray', order } : autoCollect ? {stage:'pocket'} : {}),
        id: data.nextId + i, type: type.id, ruleText: type.ruleText, html: generated.renderHTML(),
        win: generated.totalWin, summary: generated.summary };
    });
    const receipt = { order, ticket: type.id, quantity: qty, cost };
    const next = { ...account, carried: account.carried - cost, lottery: {
      ...data, nextId: data.nextId + qty, tickets: [...data.tickets, ...tickets],
      orders: [...data.orders.slice(-31), receipt],
    } };
    return { next, reply: { ...receipt, type:'lottery_bought', ...inventory(next) } };
  }

  if (!Number.isSafeInteger(msg.id) || msg.id < 1) return error('找不到这张票。');
  const ticket = data.tickets.find(item => item.id === msg.id);
  if (ticket?.stage === 'tray') return error('请先从出票托盘取票。');
  if (msg.action === 'reveal' && ticket) {
    const next = ticket.stage === 'scratched' ? undefined : { ...account, lottery:{ ...data,
      tickets:data.tickets.map(item => item === ticket ? { ...item, stage:'scratched' } : item) } };
    return { next, reply:{ type:'lottery_revealed', id:ticket.id, ...inventory(next ?? account) } };
  }
  if (msg.action === 'open' && ticket) {
    const type = types.get(ticket.type);
    return { reply: { type: 'lottery_opened', ticket: { id: ticket.id, type: ticket.type, html: ticket.html,
      scratched:ticket.stage === 'scratched', ruleText: ticket.ruleText ?? type?.legacyRuleText ?? type?.ruleText } } };
  }
  if (msg.action === 'redeem') {
    const saved = data.receipts.find(item => item.id === msg.id);
    if (saved) return { reply: { ...saved, type:'lottery_redeemed', ...inventory(account) } };
    if (ticket?.stage === 'pocket') return error('请先刮开票面，再扫码验奖。');
    if (ticket) {
      const receipt = { id: ticket.id, win: ticket.win, summary: ticket.summary };
      const next = { ...account, carried: account.carried + ticket.win, lottery: {
        ...data, tickets: data.tickets.filter(item => item !== ticket),
        receipts: [...data.receipts.slice(-31), receipt],
      } };
      return { next, reply: { ...receipt, type:'lottery_redeemed', ...inventory(next) } };
    }
  }
  return error('这张票已兑奖或已离开票夹。');
}
