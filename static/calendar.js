"use strict";

/* Il calendario riusa gli eventi annuali della home e mostra solo le prove. */
const Calendar = (() => {
  const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  const SVG = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICONS = {
    verifica: SVG('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>'),
    interrogazione: SVG('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.2-4.4A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/>'),
  };
  const NAME = { verifica: "Verifica", interrogazione: "Interrogazione" };
  let scroll, months, monthTitle, previousButton, nextButton;
  let positionedYear = null, renderedData = null, activeMonth = 0, monthCount = 0;

  const isoDate = (value) => {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  };
  const key = (day) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;

  function todayMonth() {
    const first = isoDate(renderedData.start), today = isoDate(renderedData.today);
    return (today.getFullYear() - first.getFullYear()) * 12 + today.getMonth() - first.getMonth();
  }

  function goToToday(smooth = true) {
    if (!scroll || !renderedData) return;
    goToMonth(todayMonth(), smooth);
  }

  function goToMonth(index, smooth = true) {
    activeMonth = Math.max(0, Math.min(monthCount - 1, index));
    // vista nascosta (larghezza 0): niente scroll, il mese resta quello giusto e si posiziona
    // quando il calendario torna visibile (ResizeObserver in render)
    if (!scroll.clientWidth) return paintMonthNav();
    const left = activeMonth * scroll.clientWidth;
    if (smooth) scroll.scrollTo({ left, behavior: "smooth" });
    else scroll.scrollLeft = left;
    updateMonthNav();
  }

  function updateMonthNav() {
    if (!scroll || !renderedData || !monthCount || !scroll.clientWidth) return;
    activeMonth = Math.max(0, Math.min(monthCount - 1, Math.round(scroll.scrollLeft / scroll.clientWidth)));
    paintMonthNav();
  }

  function paintMonthNav() {
    if (!renderedData || !monthCount) return;
    const first = isoDate(renderedData.start);
    const month = new Date(first.getFullYear(), first.getMonth() + activeMonth, 1);
    monthTitle.textContent = `${MONTHS[month.getMonth()]} ${month.getFullYear()}`;
    previousButton.disabled = activeMonth === 0;
    nextButton.disabled = activeMonth === monthCount - 1;
  }

  function render(data) {
    if (!scroll) {
      scroll = document.getElementById("cal-scroll");
      months = document.getElementById("cal-months");
      monthTitle = document.getElementById("cal-month-title");
      previousButton = document.getElementById("cal-prev");
      nextButton = document.getElementById("cal-next");
      scroll.addEventListener("scroll", updateMonthNav, { passive: true });
      previousButton.addEventListener("click", () => { Analytics.feature("calendar_month_nav", "prev"); goToMonth(activeMonth - 1); });
      nextButton.addEventListener("click", () => { Analytics.feature("calendar_month_nav", "next"); goToMonth(activeMonth + 1); });
      window.addEventListener("resize", () => goToMonth(activeMonth, false));
      if (window.ResizeObserver) new ResizeObserver(() => goToMonth(activeMonth, false)).observe(scroll);
    }
    if (data === renderedData) return;

    const byDay = new Map();
    data.events.filter((event) => NAME[event.kind]).forEach((event) => {
      if (!byDay.has(event.date)) byDay.set(event.date, []);
      byDay.get(event.date).push(event);
    });

    const first = isoDate(data.start), last = isoDate(data.end), today = data.today;
    const yearChanged = positionedYear !== data.start;
    const previousMonth = yearChanged ? null : activeMonth;
    months.replaceChildren();
    monthCount = 0;

    for (let month = new Date(first.getFullYear(), first.getMonth(), 1);
      month <= last;
      month = new Date(month.getFullYear(), month.getMonth() + 1, 1)) {
      const monthSection = document.createElement("section");
      monthSection.className = "cal-month";

      const grid = document.createElement("div");
      grid.className = "cal-grid";
      const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      const firstOffset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
      const weekCount = Math.ceil((firstOffset + daysInMonth) / 7);
      for (let week = 0; week < weekCount; week++) {
        const row = document.createElement("div");
        row.className = "cal-row";
        for (let weekday = 0; weekday < 7; weekday++) {
          const dayNumber = week * 7 + weekday - firstOffset + 1;
          if (dayNumber < 1 || dayNumber > daysInMonth) {
            const empty = document.createElement("span");
            empty.className = "cd-empty";
            row.append(empty);
            continue;
          }

          const day = new Date(month.getFullYear(), month.getMonth(), dayNumber);
          const dayKey = key(day), tests = byDay.get(dayKey) || [];
          const cell = document.createElement("button");
          cell.type = "button";
          cell.className = "cd" + (dayKey < today ? " past" : "") + (dayKey === today ? " today" : "");
          const number = document.createElement("span");
          number.className = "n";
          number.textContent = String(dayNumber);
          cell.append(number);

          if (tests.length) {
            const kinds = [...new Set(tests.map((event) => event.kind))];
            const icons = document.createElement("span");
            icons.className = "ic";
            icons.innerHTML = kinds.map((kind) => ICONS[kind]).join("");
            cell.append(icons);
            const description = tests.map((event) => `${NAME[event.kind]}${event.subject ? ` di ${event.subject}` : ""}`).join(", ");
            cell.title = description;
            cell.setAttribute("aria-label", `${dayNumber} ${MONTHS[day.getMonth()]}: ${description}`);
          } else {
            cell.setAttribute("aria-label", `${dayNumber} ${MONTHS[day.getMonth()]}`);
          }
          cell.addEventListener("click", () => { Analytics.feature("calendar_day_open"); EventSheet.showDay(dayKey, tests); });
          row.append(cell);
        }
        grid.append(row);
      }
      monthSection.append(grid);
      months.append(monthSection);
      monthCount++;
    }

    document.getElementById("cal").hidden = false;
    renderedData = data;
    // il mese da mostrare si decide subito: se arriva un secondo aggiornamento prima del prossimo
    // fotogramma, deve ripartire da questo mese e non dalla posizione azzerata dal nuovo contenuto
    activeMonth = Math.max(0, Math.min(monthCount - 1, yearChanged ? todayMonth() : previousMonth));
    if (yearChanged) positionedYear = data.start;
    paintMonthNav();
    requestAnimationFrame(() => goToMonth(activeMonth, false));
  }

  return { load: render, goToToday };
})();
