(() => {
  const root = document.getElementById("app");
  let csrfToken = "";
  let currentUser = null;
  let slots = [];
  let bookings = [];
  let notice = "";
  let noticeKind = "error";

  async function refreshCsrf() {
    const result = await fetch("/api/csrf", { credentials: "same-origin", cache: "no-store" });
    const data = await result.json();
    csrfToken = data.csrfToken;
  }

  async function api(url, options = {}) {
    const headers = new Headers(options.headers || {});
    const method = (options.method || "GET").toUpperCase();
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) headers.set("X-CSRF-Token", csrfToken);
    const response = await fetch(url, { ...options, method, headers, credentials: "same-origin", cache: "no-store" });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The request could not be completed.");
    return data;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, kind = "btn", onClick) {
    const node = el("button", `btn ${kind}`, text);
    node.type = "button";
    if (onClick) node.addEventListener("click", onClick);
    return node;
  }
  function showNotice(message, kind = "error") {
    notice = message;
    noticeKind = kind;
    render();
  }
  function dateTime(value) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  }
  function empty(text) { return el("div", "empty", text); }

  function renderAuth() {
    root.replaceChildren();
    root.append(el("p", "eyebrow", "Appointments made easy"));
    root.append(el("h1", "page-title", "Make time for what matters."));
    root.append(el("p", "lead", "Choose a time that works for you, book in a few clicks, and keep your appointments organized in one calm place."));
    if (notice) {
      const n = el("p", `notice ${noticeKind === "success" ? "success" : ""}`, notice);
      n.setAttribute("role", "alert");
      root.append(n);
    }
    const grid = el("div", "auth-grid");
    grid.append(authCard("Welcome back", "Sign in to see the latest available times.", "login"));
    grid.append(authCard("New to Slotwise?", "Create an account to book and manage appointments.", "signup"));
    root.append(grid);
  }

  function authCard(title, description, action) {
    const card = el("section", "card");
    card.append(el("h2", "", title), el("p", "", description));
    const form = document.createElement("form");
    form.className = "stack";
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const submit = form.querySelector("button[type=submit]");
      submit.disabled = true;
      try {
        const data = await api(`/api/auth/${action}`, {
          method: "POST",
          body: JSON.stringify({ email: form.elements.email.value, password: form.elements.password.value })
        });
        currentUser = data.user;
        csrfToken = data.csrfToken;
        notice = "";
        await loadData();
        render();
      } catch (error) {
        showNotice(error.message);
      }
    });
    const emailWrap = el("div", "field");
    const emailLabel = el("label", "", "Email address");
    emailLabel.htmlFor = `${action}-email`;
    const email = document.createElement("input");
    email.id = `${action}-email`;
    email.name = "email";
    email.type = "email";
    email.autocomplete = action === "login" ? "username" : "email";
    email.maxLength = 254;
    email.required = true;
    emailWrap.append(emailLabel, email);
    const passwordWrap = el("div", "field");
    const passwordLabel = el("label", "", "Password");
    passwordLabel.htmlFor = `${action}-password`;
    const password = document.createElement("input");
    password.id = `${action}-password`;
    password.name = "password";
    password.type = "password";
    password.autocomplete = action === "login" ? "current-password" : "new-password";
    password.minLength = 12;
    password.maxLength = 128;
    password.required = true;
    passwordWrap.append(passwordLabel, password);
    const submit = el("button", "btn", action === "login" ? "Sign in" : "Create account");
    submit.type = "submit";
    form.append(emailWrap, passwordWrap, submit);
    card.append(form);
    return card;
  }

  function render() {
    if (!currentUser) return renderAuth();
    root.replaceChildren();
    if (notice) {
      const n = el("p", `notice ${noticeKind === "success" ? "success" : ""}`, notice);
      n.setAttribute("role", "alert");
      root.append(n);
    }
    const top = el("div", "app-top");
    const titleBlock = document.createElement("div");
    titleBlock.append(el("p", "eyebrow", currentUser.role === "admin" ? "Administrator" : "Your appointments"));
    titleBlock.append(el("h1", "page-title", "Your schedule, simplified."));
    titleBlock.append(el("p", "welcome", `Signed in as ${currentUser.email}`));
    const logout = button("Sign out", "btn-secondary", async () => {
      try {
        await api("/api/auth/logout", { method: "POST" });
        currentUser = null;
        slots = [];
        bookings = [];
        csrfToken = "";
        notice = "You’ve signed out.";
        noticeKind = "success";
        await refreshCsrf();
        render();
      } catch (error) { showNotice(error.message); }
    });
    top.append(titleBlock, logout);
    root.append(top);
    const columns = el("div", "content-grid");
    columns.append(renderSlots());
    columns.append(renderBookings(currentUser.role !== "admin"));
    root.append(columns);
    if (currentUser.role === "admin") {
      root.append(renderAdminSlots());
      root.append(renderBookings(false, true));
    }
  }

  function renderSlots() {
    const panel = el("section", "panel");
    const head = el("div", "panel-head");
    const title = document.createElement("div");
    title.append(el("h2", "", currentUser.role === "admin" ? "Time slots" : "Available times"));
    title.append(el("p", "", currentUser.role === "admin" ? "Review slot availability." : "Pick a time that suits you."));
    head.append(title);
    panel.append(head);
    const list = el("div", "item-list");
    const visible = currentUser.role === "admin" ? slots : slots;
    if (!visible.length) list.append(empty(currentUser.role === "admin" ? "No slots yet. Add some below." : "There are no open times right now. Check back soon."));
    visible.forEach(slot => {
      const item = el("div", "item");
      const main = el("div", "item-main");
      main.append(el("div", "item-title", dateTime(slot.startsAt)));
      main.append(el("div", "item-sub", `${dateTime(slot.startsAt)} – ${new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(slot.endsAt))}`));
      item.append(main);
      if (currentUser.role === "admin") {
        const actions = el("div", "item-actions");
        const isFuture = new Date(slot.startsAt) > new Date();
        const state = slot.active !== 1 ? "Removed" : slot.booked ? "Booked" : (isFuture ? "Open" : "Past");
        actions.append(el("span", `status ${state === "Removed" ? "removed" : ""}`, state));
        if (slot.active === 1 && !slot.booked) {
          actions.append(button("Remove", "btn-danger small", () => removeSlot(slot.id)));
        }
        item.append(actions);
      } else {
        item.append(button("Book this time", "", () => bookSlot(slot.id)));
      }
      list.append(item);
    });
    panel.append(list);
    return panel;
  }

  function renderBookings(showOwnHeader, adminList = false) {
    const panel = el("section", `panel ${adminList ? "all-bookings" : ""}`);
    const head = el("div", "panel-head");
    const title = document.createElement("div");
    title.append(el("h2", "", adminList ? "All bookings" : "Your bookings"));
    title.append(el("p", "", adminList ? "Every customer's booking and current status." : "Keep track of upcoming and past appointments."));
    head.append(title);
    panel.append(head);
    const list = el("div", "item-list");
    const rows = adminList ? bookings : bookings.filter(item => item.userId === currentUser.id);
    if (!rows.length) list.append(empty("No bookings to show yet."));
    rows.forEach(booking => {
      const item = el("div", "item");
      const main = el("div", "item-main");
      main.append(el("div", "item-title", dateTime(booking.startsAt)));
      const details = adminList ? `${booking.email} · ${dateTime(booking.startsAt)}` : `Booked ${dateTime(booking.bookedAt)}`;
      main.append(el("div", "item-sub", details));
      item.append(main);
      const actions = el("div", "item-actions");
      if (booking.canceledAt) actions.append(el("span", "status cancelled", "Canceled"));
      else {
        actions.append(el("span", "status", "Confirmed"));
        if (!adminList && booking.userId === currentUser.id) actions.append(button("Cancel", "btn-danger small", () => cancelBooking(booking.id)));
      }
      item.append(actions);
      list.append(item);
    });
    panel.append(list);
    return panel;
  }

  function renderAdminSlots() {
    const panel = el("section", "panel admin-panel");
    panel.append(el("h2", "", "Manage availability"));
    panel.append(el("p", "muted", "Add a future time slot or remove an unbooked one. Times use your local timezone."));
    const layout = el("div", "admin-layout");
    const formWrap = el("div", "admin-form");
    formWrap.append(el("h3", "", "Add a time slot"));
    const form = document.createElement("form");
    form.className = "stack";
    const fields = [
      ["startsAt", "Start time"],
      ["endsAt", "End time"]
    ];
    fields.forEach(([name, labelText]) => {
      const wrap = el("div", "field");
      const label = el("label", "", labelText);
      label.htmlFor = `slot-${name}`;
      const input = document.createElement("input");
      input.id = `slot-${name}`;
      input.name = name;
      input.type = "datetime-local";
      input.required = true;
      wrap.append(label, input);
      form.append(wrap);
    });
    const submit = el("button", "btn", "Add slot");
    submit.type = "submit";
    form.append(submit);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const startsAt = new Date(form.elements.startsAt.value).toISOString();
        const endsAt = new Date(form.elements.endsAt.value).toISOString();
        await api("/api/admin/slots", { method: "POST", body: JSON.stringify({ startsAt, endsAt }) });
        notice = "Time slot added.";
        noticeKind = "success";
        await loadData();
        render();
      } catch (error) { showNotice(error.message); }
    });
    formWrap.append(form);
    layout.append(formWrap, thisAdminSlotSummary());
    panel.append(layout);
    return panel;
  }

  function thisAdminSlotSummary() {
    const box = el("div", "admin-form");
    box.append(el("h3", "", "Availability rules"));
    const rules = document.createElement("ul");
    ["Appointments must start at least one minute in the future.", "A slot may be up to 8 hours long, within the next year.", "A slot with an active booking cannot be removed."].forEach(text => {
      const li = document.createElement("li");
      li.className = "item-sub";
      li.textContent = text;
      rules.append(li);
    });
    box.append(rules);
    return box;
  }

  async function bookSlot(slotId) {
    try {
      await api("/api/bookings", { method: "POST", body: JSON.stringify({ slotId }) });
      notice = "Your appointment is booked.";
      noticeKind = "success";
      await loadData();
      render();
    } catch (error) { showNotice(error.message); }
  }
  async function cancelBooking(id) {
    try {
      await api(`/api/bookings/${id}/cancel`, { method: "POST", body: "{}" });
      notice = "Booking canceled.";
      noticeKind = "success";
      await loadData();
      render();
    } catch (error) { showNotice(error.message); }
  }
  async function removeSlot(id) {
    try {
      await api(`/api/admin/slots/${id}`, { method: "DELETE" });
      notice = "Time slot removed.";
      noticeKind = "success";
      await loadData();
      render();
    } catch (error) { showNotice(error.message); }
  }

  async function loadData() {
    const [slotData, bookingData] = await Promise.all([api("/api/slots"), api("/api/bookings")]);
    slots = slotData.slots;
    bookings = bookingData.bookings;
  }

  async function init() {
    try {
      await refreshCsrf();
      const me = await api("/api/me");
      currentUser = me.user;
      if (currentUser) await loadData();
      render();
    } catch {
      root.replaceChildren(el("p", "notice", "Unable to load the app. Refresh the page to try again."));
    }
  }

  init();
})();
