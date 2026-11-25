const pill = document.getElementById("live-pill");
const label = document.getElementById("live-label");

async function checkRail() {
  try {
    const res = await fetch("/health", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error("down");
    if (label) label.textContent = `rail live · v${data.version ?? "1.0"}`;
    pill?.classList.remove("down");
  } catch {
    if (label) label.textContent = "rail unreachable";
    pill?.classList.add("down");
  }
}

checkRail();
setInterval(checkRail, 30_000);

// Restrained scroll reveal.
const targets = document.querySelectorAll(".step, .risk-visual, .comp-card, .demo-band, .section-head, .defence-list li");
if ("IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  targets.forEach((el) => el.classList.add("reveal"));
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.12, rootMargin: "0px 0px -8% 0px" },
  );
  targets.forEach((el) => io.observe(el));
}

// Small count-up on the demo band figures.
const counters = document.querySelectorAll(".demo-band-stats b");
const animate = (el) => {
  const raw = el.textContent ?? "";
  const match = raw.match(/^([\d.]+)(.*)$/);
  if (!match) return;
  const end = Number(match[1]);
  if (!Number.isFinite(end) || end > 1000) return;
  const suffix = match[2];
  const start = performance.now();
  const duration = 900;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const value = end * eased;
    el.textContent = `${end % 1 === 0 ? Math.round(value) : value.toFixed(1)}${suffix}`;
    if (t < 1) requestAnimationFrame(step);
    else el.textContent = raw;
  };
  requestAnimationFrame(step);
};
if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          animate(entry.target);
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.6 },
  );
  counters.forEach((c) => io.observe(c));
}
