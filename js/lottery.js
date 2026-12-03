import { TICKET_TYPES } from './lottery-tickets.js';

const types = new Map(TICKET_TYPES.map(type => [type.id, type]));
export const TICKET_LIMIT = 100;
export const ORDER_LIMIT = 10;
const empty = { nextId: 1, tickets: [], orders: [], receipts: [] };

export function lotteryPocket(account) {
  return (account.lottery ?? empty).tickets.map(({ id, type }) => ({ id, type }));
}

export function lotteryAction(account, msg) {
  const data = account.lottery ?? empty;
  const pocket = () => lotteryPocket(account);
  const error = text => ({ reply: { type: 'lottery_error', text } });
  if (msg.action === 'pocket') return { reply: { type: 'lottery_pocket', pocket: pocket() } };

  if (msg.action === 'buy') {
    const type = types.get(msg.ticket);
    const qty = msg.quantity;
    const order = msg.order;
    if (!type || !Number.isInteger(qty) || qty < 1 || qty > ORDER_LIMIT ||
        typeof order !== 'string' || !/^[a-f0-9]{32}$/.test(order)) {
      return error('请选择票种和购买张数。');
    }
    const existing = data.orders.find(saved => saved.order === order);
    if (existing) return { reply: { ...existing, type: 'lottery_bought', pocket: pocket() } };
    if (msg.unitPrice !== type.price) return error('票价已更新，请刷新页面后再购票。');
    if (data.tickets.length + qty > TICKET_LIMIT) return error('票夹已满，请先刮开几张。');
    const cost = qty * type.price;
    if (account.carried < cost) return error('随身代币不足，可到服务台取币。');
    const tickets = Array.from({ length: qty }, (_, i) => {
      const generated = type.generate();
      return { id: data.nextId + i, type: type.id, ruleText: type.ruleText, html: generated.renderHTML(),
        win: generated.totalWin, summary: generated.summary };
    });
    const receipt = { order, ticket: type.id, quantity: qty, cost };
    const next = { ...account, carried: account.carried - cost, lottery: {
      ...data, nextId: data.nextId + qty, tickets: [...data.tickets, ...tickets],
      orders: [...data.orders.slice(-31), receipt],
    } };
    return { next, reply: { ...receipt, type: 'lottery_bought', pocket: lotteryPocket(next) } };
  }

  if (!Number.isSafeInteger(msg.id) || msg.id < 1) return error('找不到这张票。');
  const ticket = data.tickets.find(item => item.id === msg.id);
  if (msg.action === 'open' && ticket) {
    const type = types.get(ticket.type);
    return { reply: { type: 'lottery_opened', ticket: { id: ticket.id, type: ticket.type, html: ticket.html,
      ruleText: ticket.ruleText ?? type?.legacyRuleText ?? type?.ruleText } } };
  }
  if (msg.action === 'redeem') {
    const saved = data.receipts.find(item => item.id === msg.id);
    if (saved) return { reply: { ...saved, type: 'lottery_redeemed', pocket: pocket() } };
    if (ticket) {
      const receipt = { id: ticket.id, win: ticket.win, summary: ticket.summary };
      const next = { ...account, carried: account.carried + ticket.win, lottery: {
        ...data, tickets: data.tickets.filter(item => item !== ticket),
        receipts: [...data.receipts.slice(-31), receipt],
      } };
      return { next, reply: { ...receipt, type: 'lottery_redeemed', pocket: lotteryPocket(next) } };
    }
  }
  return error('这张票已兑奖或已离开票夹。');
}
