const fs = require('fs');
const { wantedDate } = require('./bookingBot');

const MIN = 60000;
const day = (now) => new Date(now + 330 * MIN).toISOString().slice(0, 10);

function pending(targets, now = Date.now()) {
  const t = day(now);
  return targets.filter((x) => {
    if (!x.event) return false;
    try { const d = wantedDate(x.date); return !d || d >= t; } catch (e) { return false; }
  });
}

function due(targets, now = Date.now()) {
  const hour = new Date(now + 330 * MIN).getUTCHours();
  return pending(targets, now).filter((x) => {
    if (x.opens) {
      const o = Date.parse(x.opens);
      return o - now <= 75 * MIN && now - o < 180 * MIN;
    }
    return hour === 18;
  });
}

function minutesFor(list, now = Date.now()) {
  const m = list.map((x) => x.opens ? Math.ceil((Date.parse(x.opens) - now) / MIN) + 15 : 90);
  return Math.min(345, Math.max(20, ...m));
}

if (require.main === module) {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(process.env.TARGETS_FILE || 'targets.json', 'utf8')); } catch (e) {}
  const d = due(list);
  const minutes = minutesFor(d.length ? d : [{}]);
  fs.writeFileSync('due.json', JSON.stringify(d, null, 2));
  console.log(`${d.length} due target(s), run ${minutes} min`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.length > 0}\nminutes=${minutes}\n`);
}

module.exports = { pending, due, minutesFor };
