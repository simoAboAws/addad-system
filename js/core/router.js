// موجّه بسيط على الـ hash: #/customers، #/customer/:id ...

export class Router extends EventTarget {
  #routes = [];

  add(pattern, handler) {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "/?$");
    this.#routes.push({ re, keys, handler, pattern });
    return this;
  }

  start() {
    window.addEventListener("hashchange", () => this.resolve());
    this.resolve();
  }

  get path() {
    return decodeURIComponent(location.hash.replace(/^#/, "")) || "/";
  }

  go(path, { replace = false } = {}) {
    const target = "#" + path;
    if (location.hash === target) return this.resolve();
    if (replace) { history.replaceState(null, "", target); this.resolve(); } else location.hash = path;
  }

  back(fallback = "/") {
    if (history.length > 1) history.back();
    else this.go(fallback);
  }

  resolve() {
    const [p, query = ""] = this.path.split("?");
    for (const r of this.#routes) {
      const m = p.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      params.query = Object.fromEntries(new URLSearchParams(query));
      this.dispatchEvent(new CustomEvent("route", { detail: { pattern: r.pattern, params } }));
      return r.handler(params);
    }
    this.go("/", { replace: true });
  }
}
