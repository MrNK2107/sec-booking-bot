const MIN = 60000;

function plan(opens, now = Date.now()) {
  const left = Math.ceil((Date.parse(opens) - now) / MIN);
  if (!Number.isFinite(left)) return null;
  if (left + 15 <= 345) return { minutes: Math.max(20, left + 15), final: true, over: left < -15 };
  return { minutes: Math.min(330, left - 20), final: false, over: false };
}

if (require.main === module) {
  const p = plan(process.env.OPENS || '');
  if (p) {
    console.log(`opens ${process.env.OPENS}: run ${p.minutes} min, final=${p.final}`);
    if (process.env.GITHUB_OUTPUT) require('fs').appendFileSync(process.env.GITHUB_OUTPUT, `minutes=${p.minutes}\nfinal=${p.final}\nover=${p.over}\n`);
  }
}

module.exports = { plan };
