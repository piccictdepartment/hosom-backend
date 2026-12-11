import { runAcademicCalendar } from "../modules/academic-years/academicYear.service.js";

const INTERVAL_MS = 10 * 60 * 1000;
let running = false;
let lastWaiting = "";

async function tick() {
  if (running) return;
  running = true;
  try {
    const report = await runAcademicCalendar();
    if (report.started.length) console.info(`Academic calendar: started ${report.started.join(", ")}`);
    if (report.closed.length) console.info(`Academic calendar: closed ${report.closed.join(", ")}`);
    if (report.enrolled) console.info(`Academic calendar: ${report.enrolled} new enrolments`);
    // Say once, not every ten minutes, why a year that is due could not start.
    const waiting = report.waiting.join(" | ");
    if (waiting && waiting !== lastWaiting) console.warn(`Academic calendar: waiting on ${waiting}`);
    lastWaiting = waiting;
  } catch (error) {
    console.error("Academic calendar job failed", error);
  } finally {
    running = false;
  }
}

/** Starts and closes academic years on their dates. Returns a stop function. */
export function startAcademicCalendarJob() {
  const first = setTimeout(() => void tick(), 5_000);
  const timer = setInterval(() => void tick(), INTERVAL_MS);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
