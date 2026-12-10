const MIN = 60000;

function plan(opens, date, now = Date.now()) {
  const left = Math.ceil((Date.parse(opens) - now) / MIN);
  if (!Number.isFinite(left)) return null;
  const end = Date.parse(`${date} 23:59:59 GMT+0530`);
  const over = Number.isFinite(end) && now > end;
  if (left > 330) return { minutes: Math.min(330, left - 20), final: false, over };
  return { minutes: 345, final: true, over };
}

if (require.main === module) {
  const p = plan(process.env.OPENS || '', process.env.DATE || '');
  if (p) {
    console.log(`opens ${process.env.OPENS}: run ${p.minutes} min, final=${p.final}, over=${p.over}`);
    if (process.env.GITHUB_OUTPUT) require('fs').appendFileSync(process.env.GITHUB_OUTPUT, `minutes=${p.minutes}\nfinal=${p.final}\nover=${p.over}\n`);
  }
}

module.exports = { plan };
