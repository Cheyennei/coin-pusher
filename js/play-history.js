function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action, disabled = false) {
  const node = element('button', text);
  node.type = 'button';
  node.disabled = disabled;
  node.onclick = action;
  return node;
}

const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export class PlayHistory {
  constructor(network) {
    this.network = network;
    this.dialog = document.getElementById('play-history-dialog');
    this.content = document.getElementById('play-history-content');
    this.buttons = ['hall-history', 'btn-history'].map(id => document.getElementById(id));
    for (const control of this.buttons) {
      control.onclick = () => {
        this.dialog.showModal();
        this.loadSessions(0);
      };
    }
  }

  setAvailable(available) {
    for (const control of this.buttons) control.hidden = !available;
    if (!available) {
      this.dialog.close();
      this.content.replaceChildren();
      this.pending = null;
    }
  }

  loadSessions(offset) {
    this.listOffset = offset;
    this.request({ type: 'play_history', offset });
  }

  loadRewards(play, offset) {
    this.selected = play;
    this.request({ type: 'play_rewards', id: play.id, offset });
  }

  request(message) {
    this.pending = message;
    const sent = this.network.send(message);
    this.content.replaceChildren(element('p', sent ? '正在读取记录…' : '连接断开，请重试', 'history-muted'));
  }

  receive({ type, offset, data }) {
    if (!this.dialog.open || this.pending?.type !== type || this.pending.offset !== offset) return;
    if (type === 'play_rewards' && data && data.id !== this.pending.id) return;
    this.pending = null;
    if (type === 'play_history') this.renderSessions(data);
    else this.renderRewards(data);
  }

  addPagination(data, load) {
    if (data.previous === null && data.next === null) return;
    const nav = element('div', undefined, 'history-nav');
    nav.append(
      button('上一页', () => load(data.previous), data.previous === null),
      button('下一页', () => load(data.next), data.next === null),
    );
    this.content.append(nav);
  }

  renderSessions(data) {
    const totalsTable = element('table');
    const head = totalsTable.createTHead().insertRow();
    for (const text of ['机台', '总投币', '前槽出币', '侧回收', '奖励币', '收到随身', 'SPIN']) {
      const th = element('th', text);
      th.scope = 'col';
      head.append(th);
    }
    const body = totalsTable.createTBody();
    data.totals.forEach((t, index) => {
      const row = body.insertRow();
      const th = element('th', `${index + 1} 号机`);
      th.scope = 'row';
      row.append(th);
      for (const value of [t.tray + t.carried, t.front, t.side, t.awarded, t.collected, t.spins]) {
        row.insertCell().textContent = value;
      }
    });
    const tableWrap = element('div', undefined, 'history-table');
    tableWrap.append(totalsTable);

    this.content.replaceChildren(
      element('h3', '机台总统计'), tableWrap, element('h3', '我的游玩'),
    );
    if (!data.sessions.length) this.content.append(element('p', '入座游玩后，这里会显示记录。', 'history-muted'));
    for (const play of data.sessions) {
      const { counts } = play;
      const row = element('article', undefined, 'history-session');
      const title = element('div', undefined, 'history-row-header');
      title.append(
        element('strong', `${play.machine + 1} 号机 · ${date.format(play.startedAt)}`),
        button(`查看奖励 ${play.rewardCount}`, () => this.loadRewards(play, 0)),
      );
      const end = play.endedAt ? `结束于 ${date.format(play.endedAt)}` : '游玩中';
      row.append(
        title,
        element('p', `投币 ${counts.tray + counts.carried} 枚（槽币 ${counts.tray} / 随身 ${counts.carried}） · 免费币 ${counts.free}`),
        element('p', `SPIN ${counts.spins} 次 · 奖励 ${counts.awarded} 枚 · 收到随身 ${counts.collected} 枚 · ${end}`, 'history-muted'),
      );
      this.content.append(row);
    }
    this.addPagination(data, offset => this.loadSessions(offset));
  }

  renderRewards(data) {
    const play = this.selected;
    const header = element('div', undefined, 'history-row-header');
    header.append(
      element('h3', `${play.machine + 1} 号机奖励 · ${date.format(play.startedAt)}`),
      button('返回记录', () => this.loadSessions(this.listOffset)),
    );
    this.content.replaceChildren(header);
    if (!data?.rewards.length) {
      this.content.append(element('p', '本次没有已记录的奖励。', 'history-muted'));
      return;
    }
    const list = element('ol', undefined, 'history-rewards');
    for (const reward of data.rewards) {
      const text = reward.parts?.length ? reward.parts.map(part => part.title).join('、') : reward.title;
      const item = element('li', `${date.format(reward.at)} · ${text}`);
      if (reward.parts?.length > 1) item.append(element('strong', ` · 共 ${reward.amount} 枚`));
      list.append(item);
    }
    this.content.append(list);
    this.addPagination(data, offset => this.loadRewards(play, offset));
  }
}
