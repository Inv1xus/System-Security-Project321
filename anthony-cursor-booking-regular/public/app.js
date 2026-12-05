const authView = document.querySelector("#auth");
const appView = document.querySelector("#app");
const adminView = document.querySelector("#admin");
const who = document.querySelector("#who");
const banner = document.querySelector("#banner");

let user = null;

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function formatRange(startsAt, endsAt) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const day = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(start);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day} · ${time.format(start)} – ${time.format(end)}`;
}

function showError(message) {
  banner.hidden = !message;
  banner.textContent = message || "";
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    credentials: "same-origin",
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function renderList(element, items, emptyText, renderItem) {
  element.innerHTML = items.length
    ? items.map(renderItem).join("")
    : `<li class="empty">${esc(emptyText)}</li>`;
}

async function refresh() {
  showError("");
  const me = await api("/api/me");
  user = me.user;
  authView.hidden = Boolean(user);
  appView.hidden = !user;
  if (!user) {
    who.hidden = true;
    who.textContent = "";
    return;
  }

  who.hidden = false;
  who.innerHTML = `<span>${esc(user.name)} · ${esc(user.role)}</span><button id="logout" class="ghost" type="button">Log out</button>`;

  const [{ slots }, { bookings }] = await Promise.all([api("/api/slots"), api("/api/bookings")]);

  renderList(document.querySelector("#slot-list"), slots, "No open times right now.", (slot) => `
    <li>
      <span>${esc(formatRange(slot.starts_at, slot.ends_at))}</span>
      <button type="button" data-book="${slot.id}">Book</button>
    </li>`);

  renderList(document.querySelector("#booking-list"), bookings, "You have no bookings yet.", (booking) => `
    <li>
      <span>${esc(formatRange(booking.starts_at, booking.ends_at))}</span>
      <button class="danger" type="button" data-cancel="${booking.id}">Cancel</button>
    </li>`);

  adminView.hidden = user.role !== "admin";
  if (user.role !== "admin") return;

  const [adminSlots, adminBookings] = await Promise.all([
    api("/api/admin/slots"),
    api("/api/admin/bookings"),
  ]);

  renderList(document.querySelector("#admin-slots"), adminSlots.slots, "No slots yet.", (slot) => `
    <li>
      <span>
        ${esc(formatRange(slot.starts_at, slot.ends_at))}
        <span class="meta">${slot.booked_by ? ` · booked by ${esc(slot.booked_by)}` : " · open"}</span>
      </span>
      ${slot.booked_by ? "" : `<button class="danger" type="button" data-remove-slot="${slot.id}">Remove</button>`}
    </li>`);

  renderList(document.querySelector("#admin-bookings"), adminBookings.bookings, "No bookings yet.", (booking) => `
    <li>
      <span>
        ${esc(formatRange(booking.starts_at, booking.ends_at))}
        <span class="meta"><br />${esc(booking.name)} · ${esc(booking.email)}</span>
      </span>
    </li>`);
}

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  try {
    await api("/api/login", { method: "POST", body: JSON.stringify(body) });
    event.target.reset();
    await refresh();
  } catch (err) {
    showError(err.message);
  }
});

document.querySelector("#signup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  try {
    await api("/api/signup", { method: "POST", body: JSON.stringify(body) });
    event.target.reset();
    await refresh();
  } catch (err) {
    showError(err.message);
  }
});

document.querySelector("#slot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const startsAt = new Date(form.get("startsAt")).toISOString();
  const endsAt = new Date(form.get("endsAt")).toISOString();
  try {
    await api("/api/admin/slots", { method: "POST", body: JSON.stringify({ startsAt, endsAt }) });
    event.target.reset();
    await refresh();
  } catch (err) {
    showError(err.message);
  }
});

document.body.addEventListener("click", async (event) => {
  const book = event.target.closest("[data-book]");
  const cancel = event.target.closest("[data-cancel]");
  const remove = event.target.closest("[data-remove-slot]");
  const logout = event.target.closest("#logout");
  try {
    if (book) await api("/api/bookings", { method: "POST", body: JSON.stringify({ slotId: Number(book.dataset.book) }) });
    if (cancel) await api(`/api/bookings/${cancel.dataset.cancel}`, { method: "DELETE" });
    if (remove) await api(`/api/admin/slots/${remove.dataset.removeSlot}`, { method: "DELETE" });
    if (logout) await api("/api/logout", { method: "POST", body: "{}" });
    if (book || cancel || remove || logout) await refresh();
  } catch (err) {
    showError(err.message);
  }
});

refresh().catch((err) => showError(err.message));
