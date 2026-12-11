/* ============================================================
   错题卡 —— 8 个模块，填写 + 导出 A4 PDF
   改文案 / 死因 / 考点库请动 config.js
   ============================================================ */

(function () {
  "use strict";

  var MODE = "math";                       /* math | read */
  var MODE_STORE = "cuoti:mode:v1";
  var STORE = "cuoti:card:v5";
  var STORE_READ = "cuoti:card:read:v1";
  var LIB_STORE = "cuoti:lib:v1";
  var MAX_SIDE = 1400;
  var JPEG_Q = 0.85;

  var TEXT_KEYS_BY = {
    math: ["point", "solution", "solution2", "improve", "answer", "wrong", "reasonOther"],
    read: ["solution", "cod", "improve", "trans", "right", "wrongopt", "vocab"]
  };
  var IMG_KEYS_BY = {
    math: ["draft", "blank", "solution", "solution2"],
    read: ["board", "blank", "solution"]
  };

  function textKeys() { return TEXT_KEYS_BY[MODE] || TEXT_KEYS_BY.math; }
  function imgKeys() { return IMG_KEYS_BY[MODE] || IMG_KEYS_BY.math; }
  function storeKey() { return MODE === "read" ? STORE_READ : STORE; }

  var state = null;
  var pendingSlot = null;
  var activeSlot = null;
  var saveTimer = null;
  var warnedQuota = false;

  var pages = document.getElementById("pages");
  var fileInput = document.getElementById("fileInput");
  var mbar = document.getElementById("mbar");

  /* ---------------- 小工具 ---------------- */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  var ZW = "\u200b";

  function uid() {
    return Math.random().toString(36).slice(2, 9);
  }

  function findCard(id) {
    for (var i = 0; i < state.cards.length; i++) {
      if (state.cards[i].id === id) return state.cards[i];
    }
    return null;
  }

  function emptyCard() {
    if (MODE === "read") {
      return {
        id: uid(),
        images: { board: [], blank: [], solution: [] },
        solMode: "text",
        reasons: [],
        text: { solution: "", cod: "", improve: "", trans: "", right: "", wrongopt: "", vocab: "" }
      };
    }
    return {
      id: uid(),
      images: { draft: [], blank: [], solution: [], solution2: [] },
      reasons: [],
      solMode: "text",
      sol2Mode: "text",
      ink: { p1: "", p2: "" },
      text: { point: "", solution: "", solution2: "", improve: "", answer: "", wrong: "", reasonOther: "" }
    };
  }

  function formCfg() { return MODE === "read" ? READ : FORM; }

  function defaultState() {
    var cfg = formCfg();
    return {
      grade: cfg.grade || "", unit: cfg.unit || "",
      srcType: "real", topic: "1", year: "", month: "", paper: "", unitNo: "1",
      cards: [emptyCard()]
    };
  }

  /* ---------------- 富文本：只留我们自己的节点 ---------------- */

  function cleanInto(src, dest) {
    for (var n = src.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        dest.appendChild(document.createTextNode(n.data));
        continue;
      }
      if (n.nodeType !== 1) continue;

      var tag = n.tagName;

      if (tag === "BR") {
        dest.appendChild(document.createElement("br"));
        continue;
      }

      if (tag === "DIV" || tag === "P") {
        if (dest.childNodes.length) dest.appendChild(document.createElement("br"));
        cleanInto(n, dest);
        continue;
      }

      if (tag === "SPAN") {
        var cls = (n.getAttribute("class") || "").split(/\s+/).filter(function (c) {
          return c === "rad" || c === "rad-sym" || c === "rad-in" ||
                 c === "frac" || c === "num" || c === "den";
        });
        var sp = document.createElement("span");
        if (cls.length) sp.className = cls.join(" ");
        cleanInto(n, sp);
        dest.appendChild(sp);
        continue;
      }

      if (tag === "SUP" || tag === "SUB" || tag === "B" || tag === "I") {
        var el = document.createElement(tag.toLowerCase());
        cleanInto(n, el);
        dest.appendChild(el);
        continue;
      }

      cleanInto(n, dest);
    }
  }

  function sanitize(html) {
    if (!html) return "";
    var box = document.createElement("div");
    box.innerHTML = String(html);
    var out = document.createElement("div");
    cleanInto(box, out);
    return out.innerHTML;
  }

  function plainOf(html) {
    var box = document.createElement("div");
    box.innerHTML = sanitize(html);
    return (box.textContent || "").replace(/\u200b/g, "");
  }

  /* ---------------- 光标 ---------------- */

  function setCaret(node, atEnd) {
    var r = document.createRange();
    if (node.nodeType === 3) {
      r.setStart(node, atEnd ? node.data.length : 0);
    } else {
      r.selectNodeContents(node);
      r.collapse(false);
    }
    r.collapse(true);
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  function caretAfter(el) {
    if (!el.nextSibling) el.parentNode.appendChild(document.createTextNode(ZW));
    var r = document.createRange();
    r.setStartAfter(el);
    r.collapse(true);
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  function atomAround(node, ed) {
    var n = node.nodeType === 1 ? node : node.parentNode;
    while (n && n !== ed) {
      if (n.classList && n.classList.contains("rad-in")) return n;
      if (n.classList && n.classList.contains("frac")) return n;
      var t = n.tagName;
      if (t === "SUP" || t === "SUB") return n;
      n = n.parentNode;
    }
    return null;
  }

  function fracAround(node, ed) {
    var n = node ? (node.nodeType === 1 ? node : node.parentNode) : null;
    while (n && n !== ed) {
      if (n.classList && n.classList.contains("frac")) return n;
      n = n.parentNode;
    }
    return null;
  }

  /* 根号内层 → 整个根号 */
  function outerAtom(el) {
    var p = el.parentNode;
    if (el.classList && el.classList.contains("rad-in") &&
        p && p.classList && p.classList.contains("rad")) return p;
    return el;
  }

  function exitAtom(el, withSpace) {
    var out = outerAtom(el);
    caretAfter(out);
    if (withSpace) {
      var t = document.createTextNode(" ");
      var r = window.getSelection().getRangeAt(0);
      r.insertNode(t);
      setCaret(t, true);
    }
  }

  function lineBreak() {
    var sel = window.getSelection();
    if (!sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    var br = document.createElement("br");
    var t = document.createTextNode(ZW);
    r.insertNode(br);
    br.parentNode.insertBefore(t, br.nextSibling);
    setCaret(t, true);
  }

  /* ---------------- 数学原子 ---------------- */

  var SYMBOLS = {
    sqrt: null, cbrt: null,
    pi: "π", theta: "θ", alpha: "α", beta: "β", delta: "Δ",
    le: "≤", ge: "≥", ne: "≠", approx: "≈",
    times: "×", div: "÷", pm: "±", deg: "°",
    infty: "∞", angle: "∠", perp: "⊥", parallel: "∥"
  };

  var WORD_RE = new RegExp(
    "(?:^|[\\s(\\[{\\u200b])(sqrt|cbrt|pi|theta|alpha|beta|delta|le|ge|ne|approx|times|div|pm|deg|infty|angle|perp|parallel)([\\s]?)$"
  );

  function buildAtom(kind) {
    var wrap;
    if (kind === "sqrt" || kind === "cbrt") {
      wrap = document.createElement("span");
      wrap.className = "rad";
      var sym = document.createElement("span");
      sym.className = "rad-sym";
      sym.textContent = kind === "sqrt" ? "\u221a" : "\u221b";
      var body = document.createElement("span");
      body.className = "rad-in";
      body.textContent = ZW;
      wrap.appendChild(sym);
      wrap.appendChild(body);
      return { node: wrap, caret: body };
    }
    if (kind === "sup" || kind === "sub") {
      var s = document.createElement(kind);
      s.textContent = ZW;
      return { node: s, caret: s };
    }
    return { node: document.createTextNode(kind), caret: null };
  }

  function insertAtom(kind) {
    var ed = document.activeElement;
    if (!ed || !ed.classList || !ed.classList.contains("mf")) return;

    var sel = window.getSelection();
    var r = sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!r || !ed.contains(r.startContainer)) {
      r = document.createRange();
      r.selectNodeContents(ed);
      r.collapse(false);
    }
    r.deleteContents();

    var a = buildAtom(kind);
    r.insertNode(a.node);

    if (a.caret) setCaret(a.caret.firstChild || a.caret, true);
    else if (a.node.nodeType === 3) setCaret(a.node, true);

    afterEdit(ed);
  }

  /* ---------------- 输入时把 sqrt 变成根号 ---------------- */

  function expandAtCaret(ed) {
    var sel = window.getSelection();
    if (!sel.rangeCount) return false;
    var r = sel.getRangeAt(0);
    if (!r.collapsed) return false;

    var node = r.startContainer;
    if (node.nodeType !== 3) return false;

    var before = node.data.slice(0, r.startOffset);
    var m = before.match(WORD_RE);
    if (!m) return false;

    var word = m[1];
    var tail = m[2] || "";
    var start = r.startOffset - word.length - tail.length;

    var cut = document.createRange();
    cut.setStart(node, start);
    cut.setEnd(node, r.startOffset);
    cut.deleteContents();

    var a = buildAtom(SYMBOLS[word] || word);
    cut.insertNode(a.node);

    if (a.caret) {
      var target = a.caret;
      setCaret(target.firstChild || target, true);
      /* Chrome 会在 input 事件结束时把光标抹回插入点之后，延迟再放一次 */
      setTimeout(function () {
        if (target.isConnected) setCaret(target.firstChild || target, true);
      }, 0);
    } else if (a.node.nodeType === 3) {
      setCaret(a.node, true);
    }
    return true;
  }

  /* ---------------- 存档 ---------------- */

  /* 读存档并补齐字段，读不到返回 null */
  function readSaved() {
    try {
      var raw = localStorage.getItem(storeKey());
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !d.cards || !d.cards.length) return null;
      d.cards.forEach(function (c) {
        c.images = c.images || {};
        imgKeys().forEach(function (k) {
          c.images[k] = Array.isArray(c.images[k]) ? c.images[k] : [];
        });
        c.text = c.text || {};
        textKeys().forEach(function (k) {
          if (typeof c.text[k] !== "string") c.text[k] = "";
        });
        c.reasons = Array.isArray(c.reasons) ? c.reasons : [];
        if (c.solMode !== "image") c.solMode = "text";
      });
      return d;
    } catch (e) { return null; }
  }

  /* 有没有真的写过东西（纯空卡片不算） */
  function hasContent(d) {
    if (!d || !d.cards) return false;
    return d.cards.some(function (c) {
      if (c.reasons && c.reasons.length) return true;
      var t = c.text || {};
      var tk = textKeys();
      for (var i = 0; i < tk.length; i++) {
        if (plainOf(t[tk[i]] || "").trim()) return true;
      }
      var im = c.images || {};
      var ik = imgKeys();
      for (var j = 0; j < ik.length; j++) {
        if ((im[ik[j]] || []).length) return true;
      }
      return false;
    });
  }

  /* 打开先给全新一张；上次有内容的话挂在「继续上次」上，点了才回来 */
  var pendingSaved = null;

  /* ---------------- 账户（本机，多个人分开用同一台设备） ---------------- */

  var ACC_KEY = "cuoti:acc:v1";
  var ACCOUNTS_DB = "accounts";
  var accounts = [];
  var CUR_ACC = null;

  function b64(buf) {
    var b = new Uint8Array(buf), s = "";
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function unb64(str) {
    var s = atob(str), b = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }
  function hashPass(pass, saltB64) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"])
      .then(function (k) {
        return crypto.subtle.deriveBits(
          { name: "PBKDF2", salt: unb64(saltB64), iterations: 120000, hash: "SHA-256" },
          k, 256
        );
      }).then(b64);
  }
  function findAcc(name) {
    for (var i = 0; i < accounts.length; i++) if (accounts[i].name === name) return accounts[i];
    return null;
  }

  function loadAccounts() {
    return kvGet(ACCOUNTS_DB).then(function (a) {
      accounts = Array.isArray(a) ? a : [];
      if (!accounts.length) {
        accounts = [{ name: "本机", salt: "", hash: "", created: Date.now() }];
        return kvSet(ACCOUNTS_DB, accounts);
      }
    }).catch(function () {
      accounts = [{ name: "本机", salt: "", hash: "", created: Date.now() }];
    }).then(function () {
      var last = null;
      try { last = localStorage.getItem(ACC_KEY); } catch (e) {}
      CUR_ACC = findAcc(last) ? last : null;
    });
  }

  /* ---------------- 本机数据库（IndexedDB，比 localStorage 大得多） ---------------- */

  var IDB_NAME = "cuoti";
  var IDB_VER = 1;
  var _db = null;

  function idbOpen() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error("no-idb")); return; }
      var r = indexedDB.open(IDB_NAME, IDB_VER);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      };
      r.onsuccess = function () { _db = r.result; res(_db); };
      r.onerror = function () { rej(r.error || new Error("idb")); };
    });
  }

  function kvGet(k) {
    return idbOpen().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction("kv", "readonly").objectStore("kv").get(k);
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }

  function kvSet(k, v) {
    return idbOpen().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction("kv", "readwrite").objectStore("kv").put(v, k);
        q.onsuccess = function () { res(true); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }

  /* ---------------- 仓库：存多份错题 ---------------- */

  var lib = { items: [] };
  var CURID = null;
  var dirty = false;
  var libTab = "read";

  function libKey() { return "lib:" + (CUR_ACC || "local"); }

  function allLibKeys() {
    return idbOpen().then(function (db) {
      return new Promise(function (res) {
        var r = db.transaction("kv", "readonly").objectStore("kv").getAllKeys();
        r.onsuccess = function () { res(r.result || []); };
        r.onerror = function () { res([]); };
      });
    }).catch(function () { return []; });
  }

  /* 以前是按账户名存的（lib:小李 …），现在只留一份本机，先把最厚的那份搬过来 */
  function adoptOldLib(emptyOne) {
    return allLibKeys().then(function (keys) {
      var cand = keys.filter(function (k) { return typeof k === "string" && k.indexOf("lib:") === 0 && k !== libKey(); });
      if (!cand.length) { if (emptyOne && emptyOne.items) lib = emptyOne; return; }
      return Promise.all(cand.map(function (k) { return kvGet(k); })).then(function (arr) {
        var best = null, bestN = 0;
        arr.forEach(function (v) {
          var n = v && v.items ? v.items.length : 0;
          if (n > bestN) { bestN = n; best = v; }
        });
        if (best && best.items) lib = best;
        else if (emptyOne && emptyOne.items) lib = emptyOne;
      });
    }).catch(function () { if (emptyOne && emptyOne.items) lib = emptyOne; });
  }

  function loadLib() {
    return kvGet(libKey()).then(function (o) {
      if (o && o.items && o.items.length) { lib = o; return; }
      return adoptOldLib(o);
      /* 第一次用 IndexedDB：把老 localStorage 里的东西搬过来 */
      if (!lib.items || !lib.items.length) {
        var old = null;
        try { old = JSON.parse(localStorage.getItem(LIB_STORE) || "null"); } catch (e) {}
        if (old && old.items) lib = old;
      }
    }).catch(function () {
      try {
        var old2 = JSON.parse(localStorage.getItem(LIB_STORE) || "null");
        if (old2 && old2.items) lib = old2;
      } catch (e) {}
    }).then(function () {
      if (!lib.items) lib.items = [];

      /* 更早的版本只留了一份草稿，也搬进来，别丢 */
      if (!lib.items.length) {
        var legacy = [
          { m: "read", k: STORE_READ, t: "上次的阅读" },
          { m: "math", k: STORE, t: "上次的数学" }
        ];
        for (var i = 0; i < legacy.length; i++) {
          try {
            var r = localStorage.getItem(legacy[i].k);
            if (!r) continue;
            var d = JSON.parse(r);
            if (!hasContent(d)) continue;
            lib.items.push({
              id: uid(), mode: legacy[i].m, title: legacy[i].t,
              updated: Date.now(), data: d
            });
          } catch (e) {}
        }
      }
      if (lib.items.length) saveLib();
      return lib;
    });
  }

  function saveLib() {
    if (libCount) libCount.textContent = lib.items.length ? lib.items.length + " 道" : "还空着";
    kvSet(libKey(), lib).catch(function (e) {
      if (!warnedQuota) {
        warnedQuota = true;
        alert("本机存储写不进去了，新的内容可能没保存。\n先在设置里「备份到文件」，再删掉几道旧的。");
      }
    });
  }

  function entryOf(id) {
    for (var i = 0; i < lib.items.length; i++) if (lib.items[i].id === id) return lib.items[i];
    return null;
  }

  function curEntry() { return CURID ? entryOf(CURID) : null; }

  /* 把当前 state 写回它那一份；还没有就现开一份 */
  function persist() {
    if (!state) return;
    var e = curEntry();
    if (!e) {
      if (!hasContent(state) && !dirty) return;   /* 一张白纸就别占仓库了 */
      CURID = uid();
      e = { id: CURID, mode: MODE, title: "", updated: Date.now(), data: state };
      lib.items.unshift(e);
    }
    e.data = state;
    e.mode = MODE;
    e.updated = Date.now();
    saveLib();
    syncUrl();
    updateCzCount();
  }

  function newEntry(m, silent) {
    if (m !== "read") m = "math";
    MODE = m;
    try { localStorage.setItem(MODE_STORE, m); } catch (e) {}
    memStates = { math: null, read: null };
    applyModeChrome();
    state = defaultState();
    dirty = false;
    CURID = uid();
    lib.items.unshift({ id: CURID, mode: m, title: "", updated: Date.now(), data: state });
    saveLib();
    setTitleUI(true);
    renderAll();
    if (homeEl) homeEl.hidden = true;
    if (!silent) go(m === "read" ? "reading" : "math", CURID);
    autoDesmos();
    window.scrollTo(0, 0);
  }

  function openEntry(id, silent) {
    var e = entryOf(id);
    if (!e) return;
    MODE = e.mode === "read" ? "read" : "math";
    try { localStorage.setItem(MODE_STORE, MODE); } catch (ev) {}
    memStates = { math: null, read: null };
    CURID = id;
    applyModeChrome();
    state = e.data || defaultState();
    e.data = state;
    setTitleUI(true);
    renderAll();
    closeLib();
    if (homeEl) homeEl.hidden = true;
    if (!silent) go(MODE === "read" ? "reading" : "math", CURID);
    autoDesmos();
    window.scrollTo(0, 0);
  }

  function delEntry(id) {
    var e = entryOf(id);
    if (!e) return;
    if (!confirm("删掉「" + (e.title || "未命名") + "」？删了找不回来。")) return;
    lib.items = lib.items.filter(function (x) { return x.id !== id; });
    if (CURID === id) CURID = null;
    saveLib();
    renderLib();
  }

  var titleWrap = document.getElementById("titleWrap");
  var titleInput = document.getElementById("titleInput");
  var libPanel = document.getElementById("libPanel");
  var libList = document.getElementById("libList");
  var libCount = document.getElementById("libCount");

  function setTitleUI(show) {
    var e = curEntry();
    if (titleInput) titleInput.value = e ? (e.title || "") : "";
    if (titleWrap) titleWrap.hidden = !show;
  }

  if (titleInput) {
    titleInput.addEventListener("input", function () {
      var e = curEntry();
      if (!e) { dirty = true; persist(); e = curEntry(); }
      if (!e) return;
      e.title = titleInput.value.slice(0, 40);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveLib, 300);
    });
    titleInput.addEventListener("blur", function () { persist(); });
    titleInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); titleInput.blur(); }
    });
  }

  function libHead(d) {
    var t = d.srcType || "";
    if (t === "train") return "专训题 Topic " + (d.topic || "-");
    if (t === "freq") return "高频题";
    if (t === "td") return "TD 单元 " + (d.unitNo || "-");
    if (t === "real") {
      var b = [];
      if (d.year) b.push(d.year + " 年");
      if (d.month) b.push(d.month + " 月");
      if (d.paper) b.push(d.paper);
      return b.join(" ") || "真题模考";
    }
    return d.grade || "";
  }

  function fmtDay(t) {
    var d = new Date(t || Date.now());
    return (d.getMonth() + 1) + " 月 " + d.getDate() + " 日";
  }

  function renderLib() {
    if (libCount) libCount.textContent = lib.items.length ? lib.items.length + " 道" : "还空着";
    if (!libList) return;
    var arr = lib.items.filter(function (x) { return x.mode === libTab; });
    arr.sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
    if (!arr.length) {
      libList.innerHTML = '<p class="lib-empty">' + (libTab === "read" ? "阅读" : "数学") +
        '这边还空着。回首页点上面那张卡，写一道就进来了。</p>';
      return;
    }
    var out = "";
    for (var i = 0; i < arr.length; i++) {
      var e = arr[i];
      var pc = e.data && e.data.cards ? e.data.cards.length : 0;
      var bits = [];
      var tag = libHead(e.data || {});
      if (tag) bits.push(tag);
      bits.push(pc + " 张");
      bits.push(fmtDay(e.updated));
      out += '<div class="lib-row">' +
        '<button class="lib-item" type="button" data-open="' + e.id + '">' +
        '<span class="lib-nm">' + esc(e.title || "未命名") + '</span>' +
        '<span class="lib-sub">' + esc(bits.join(" · ")) + '</span>' +
        '</button>' +
        '<button class="lib-del" type="button" data-del="' + e.id + '" aria-label="删除">×</button>' +
        '</div>';
    }
    libList.innerHTML = out;
    updateCzCount();
  }

  var libMask = document.getElementById("libMask");

  function openLib() {
    if (!libPanel) return;
    libTab = "read";
    Array.prototype.forEach.call(libPanel.querySelectorAll(".lib-tab"), function (b) {
      b.classList.toggle("on", b.getAttribute("data-lib") === "read");
    });
    renderLib();
    libPanel.hidden = false;
    if (libMask) libMask.hidden = false;
  }

  function closeLib() {
    if (libPanel) libPanel.hidden = true;
    if (libMask) libMask.hidden = true;
  }

  if (libMask) libMask.addEventListener("click", closeLib);

  var libBtn = document.getElementById("libBtn");
  if (libBtn) libBtn.addEventListener("click", openLib);
  var libClose = document.getElementById("libClose");
  if (libClose) libClose.addEventListener("click", closeLib);
  if (libPanel) {
    libPanel.addEventListener("click", function (e) {
      var tb = e.target.closest ? e.target.closest("[data-lib]") : null;
      if (tb) {
        libTab = tb.getAttribute("data-lib") === "math" ? "math" : "read";
        Array.prototype.forEach.call(libPanel.querySelectorAll(".lib-tab"), function (b) {
          b.classList.toggle("on", b === tb);
        });
        renderLib();
        return;
      }
      var del = e.target.closest ? e.target.closest("[data-del]") : null;
      if (del) { delEntry(del.getAttribute("data-del")); return; }
      var op = e.target.closest ? e.target.closest("[data-open]") : null;
      if (op) openEntry(op.getAttribute("data-open"));
    });
  }

  function load() {
    state = defaultState();
  }

  /* 关页面/切后台时立刻落盘，避免最后几个字没写上 */
  function flushSave() {
    clearTimeout(saveTimer);
    persist();
  }
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flushSave();
  });

  function save() {
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 400);
  }

  /* ---------------- 图片 ---------------- */

  function compress(img) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var k = Math.min(1, MAX_SIDE / Math.max(w, h));
    w = Math.max(1, Math.round(w * k));
    h = Math.max(1, Math.round(h * k));

    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL("image/jpeg", JPEG_Q);
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) return reject(new Error("not image"));
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        try { resolve(compress(img)); } catch (e) { reject(e); }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("load failed"));
      };
      img.src = url;
    });
  }

  function addFiles(slotKey, files) {
    if (!slotKey) return;
    var parts = slotKey.split(":");
    var card = findCard(parts[0]);
    if (!card) return;
    var key = parts[1];

    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return /^image\//.test(f.type);
    });
    if (!list.length) return;

    var limit = FORM.maxImages || 3;
    var room = limit - card.images[key].length;
    if (room <= 0) { alert("这一格最多贴 " + limit + " 张图"); return; }
    list = list.slice(0, room);

    Promise.all(list.map(readFile)).then(function (urls) {
      card.images[key] = card.images[key].concat(urls.filter(Boolean));
      renderThumbs(slotKey);
      save();
    }).catch(function () {
      alert("有张图读不出来，换一张试试");
    });
  }

  function removeImage(slotKey, i) {
    var parts = slotKey.split(":");
    var card = findCard(parts[0]);
    if (!card) return;
    card.images[parts[1]].splice(i, 1);
    renderThumbs(slotKey);
    save();
  }

  function renderThumbs(slotKey) {
    var slot = document.querySelector('[data-slot="' + slotKey + '"]');
    if (!slot) return;
    var parts = slotKey.split(":");
    var card = findCard(parts[0]);
    if (!card) return;
    var list = card.images[parts[1]] || [];

    slot.classList.toggle("has", list.length > 0);

    var box = slot.querySelector(".thumbs");
    if (!box) return;
    box.innerHTML = "";

    list.forEach(function (src, i) {
      var t = document.createElement("div");
      t.className = "thumb";

      var img = document.createElement("img");
      img.src = src;
      img.alt = "";

      var del = document.createElement("button");
      del.type = "button";
      del.className = "thumb-del";
      del.textContent = "\u00d7";
      del.setAttribute("aria-label", "删除这张图");
      del.setAttribute("data-card", card.id);
      del.setAttribute("data-slot", parts[1]);
      del.setAttribute("data-i", String(i));

      t.appendChild(img);
      t.appendChild(del);
      box.appendChild(t);
    });

    var limit = FORM.maxImages || 3;
    if (list.length && list.length < limit) {
      var add = document.createElement("button");
      add.type = "button";
      add.className = "thumb-add";
      add.textContent = "\uff0b";
      add.setAttribute("data-add", card.id + ":" + parts[1]);
      add.setAttribute("aria-label", "再加一张图");
      box.appendChild(add);
    }
  }

  /* ---------------- 生成页面 ---------------- */

  function slotHTML(card, key, hint) {
    var k = card.id + ":" + key;
    return '<div class="slot" data-slot="' + k + '" role="button" tabindex="0" aria-label="上传图片">' +
      '<div class="slot-empty">' + esc(hint) + "</div>" +
      '<div class="thumbs" data-thumbs="' + k + '"></div>' +
      "</div>";
  }

  function mfHTML(card, key, hint, cls) {
    return '<div class="mf' + (cls ? " " + cls : "") + '" contenteditable="true" spellcheck="false"' +
      ' role="textbox" data-text="' + card.id + ":" + key + '" data-ph="' + esc(hint) + '">' +
      sanitize(card.text[key]) + "</div>";
  }

  /* ---------------- 数学表头：来源 / Topic / 年月份卷型 / 单元 ---------------- */

  var SRC_TYPES = [
    { k: "train", t: "专训题" },
    { k: "freq", t: "高频题" },
    { k: "real", t: "真题模考" },
    { k: "td", t: "TD" }
  ];
  var MONTHS = ["3", "4", "5", "6", "8", "10", "11", "12"];
  var PAPERS = ["国际 A 卷", "北美 A 卷", "美国 A 卷"];
  var YEARS = (function () {
    var a = [];
    for (var y = 2026; y >= 2015; y--) a.push(String(y));
    return a;
  })();
  var TOPICS = (function () {
    var a = [];
    for (var i = 1; i <= 26; i++) a.push(String(i));
    return a;
  })();
  var UNITS = ["1", "2", "3", "4", "5", "6", "7", "8"];

  function opts(list, cur, suffix) {
    var h = "";
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      h += '<option value="' + esc(v) + '"' + (String(cur) === String(v) ? " selected" : "") + ">" +
        esc(v + (suffix || "")) + "</option>";
    }
    return h;
  }

  function headText() {
    var t = state.srcType || "real";
    if (t === "train") return "专训题 · Topic " + (state.topic || "—");
    if (t === "freq") return "高频题";
    if (t === "td") return "TD · 单元 " + (state.unitNo || "—");
    var bits = [];
    if (state.year) bits.push(state.year + " 年");
    if (state.month) bits.push(state.month + " 月");
    if (state.paper) bits.push(state.paper);
    return bits.length ? bits.join(" ") : "真题模考";
  }

  function headEdit() {
    var t = state.srcType || "real";
    var h = '<label class="doc-f"><span class="doc-k">题目</span>' +
      '<select class="doc-sel" data-pick="srcType">' +
      SRC_TYPES.map(function (o) {
        return '<option value="' + o.k + '"' + (o.k === t ? " selected" : "") + ">" + o.t + "</option>";
      }).join("") + "</select></label>";

    if (t === "train") {
      h += '<label class="doc-f"><span class="doc-k">Topic</span>' +
        '<select class="doc-sel" data-pick="topic">' + opts(TOPICS, state.topic) + "</select></label>";
    } else if (t === "td") {
      h += '<label class="doc-f"><span class="doc-k">单元</span>' +
        '<select class="doc-sel" data-pick="unitNo">' + opts(UNITS, state.unitNo) + "</select></label>";
    } else if (t === "real") {
      h += '<label class="doc-f"><span class="doc-k">年数</span>' +
        '<select class="doc-sel" data-pick="year"><option value="">—</option>' + opts(YEARS, state.year) + "</select></label>";
      h += '<label class="doc-f"><span class="doc-k">月份</span>' +
        '<select class="doc-sel" data-pick="month"><option value="">—</option>' + opts(MONTHS, state.month, " 月") + "</select></label>";
      h += '<label class="doc-f"><span class="doc-k">卷型</span>' +
        '<select class="doc-sel" data-pick="paper"><option value="">—</option>' + opts(PAPERS, state.paper) + "</select></label>";
    }
    return h;
  }

  function headStatic() {
    return '<span class="doc-f"><span class="doc-k">题目</span><span class="doc-v">' + esc(headText()) + "</span></span>";
  }

  function sheetHTML(card, i) {
    var L = FORM.labels;
    var H = FORM.hints;
    var cid = card.id;

    var head = (i === 0) ? headEdit() : headStatic();

    var draft = '<div class="c c-draft">' +
      '<div class="c-h"><span class="t-orange">' + esc(L.draft[0]) + '</span> <i class="t-note">' + esc(L.draft[1]) + "</i></div>" +
      '<div class="c-b">' + slotHTML(card, "draft", H.draft) + "</div></div>";

    var wrong = '<div class="c c-wrong">' +
      '<div class="c-h"><span class="t-purple">' + esc(L.wrong) + "</span></div>" +
      '<div class="c-b">' + mfHTML(card, "wrong", H.wrong) + "</div></div>";

    var blank = '<div class="c c-blank">' +
      '<div class="c-h"><span class="t-orange">' + esc(L.blank[0]) + '</span> <i class="t-note">' + esc(L.blank[1]) + "</i></div>" +
      '<div class="c-b">' + slotHTML(card, "blank", H.blank) + "</div></div>";

    var point = '<div class="c c-point">' +
      '<div class="c-h"><span class="t-blue">' + esc(L.point) + "</span></div>" +
      '<div class="c-b"><input class="input-line" list="pointList" data-text="' + cid + ':point"' +
      ' placeholder="' + esc(H.point) + '" value="' + esc(card.text.point) + '"></div></div>';

    function czChip(val, label, alt) {
      var on = card.reasons.indexOf(val) >= 0 || (alt && card.reasons.indexOf(alt) >= 0);
      return '<button type="button" class="cz' + (on ? " on" : "") + '" data-cause="' + cid +
        '" data-val="' + esc(val) + '"' + (alt ? ' data-alt="' + esc(alt) + '"' : "") + ">" + esc(label) + "</button>";
    }

    var czBlock;
    if (card._czAll) {
      czBlock = causeGroups().map(function (g) {
        return '<div class="cz-g"><span class="cz-gn">' + esc(g.g) + '</span><span class="cz-list">' +
          g.items.map(function (it) { return czChip(g.g + "\u00b7" + it, it); }).join("") +
          "</span></div>";
      }).join("") +
      '<div class="cz-g"><span class="cz-gn"></span><span class="cz-list">' +
      '<button type="button" class="cz cz-toggle" data-czmore="' + cid + '">收起</button></span></div>';
    } else {
      czBlock = '<div class="cz-g cz-quick"><span class="cz-list">' +
        (FORM.quickCauses || []).map(function (v) {
          var t = QUICK_MAP[v];
          return czChip(t || v, v, t ? v : null);
        }).join("") +
        '<button type="button" class="cz cz-toggle" data-czmore="' + cid + '">更多</button>' +
        "</span></div>";
    }

    var reason = '<div class="c c-reason">' +
      '<div class="c-h"><span class="t-red">' + esc(L.reason) + "</span></div>" +
      '<div class="c-b"><div class="cz-wrap">' + czBlock + "</div>" +
      '<input class="input-line" data-text="' + cid + ':reasonOther" placeholder="' + esc(H.reasonOther) + '" value="' +
      esc(card.text.reasonOther) + '"></div></div>';

    var m1 = card.solMode === "image" ? "image" : "text";
    var m2 = card.sol2Mode === "image" ? "image" : "text";
    var seg1 = '<span class="seg seg-mini">' +
      '<button type="button" data-solmode="text"' + (m1 === "text" ? ' class="on"' : "") + ">" + esc(FORM.solutionModes.text) + "</button>" +
      '<button type="button" data-solmode="image"' + (m1 === "image" ? ' class="on"' : "") + ">" + esc(FORM.solutionModes.image) + "</button>" +
      "</span>";
    var seg2 = '<span class="seg seg-mini">' +
      '<button type="button" data-solmode="text"' + (m2 === "text" ? ' class="on"' : "") + ">" + esc(FORM.solutionModes.text) + "</button>" +
      '<button type="button" data-solmode="image"' + (m2 === "image" ? ' class="on"' : "") + ">" + esc(FORM.solutionModes.image) + "</button>" +
      "</span>";

    var pen1 = '<button class="ink-btn" type="button" data-ink-pen="1" aria-pressed="false" title="在这块上手写">\u270e</button>' +
      '<button class="ink-btn ink-clear" type="button" data-ink-clear="1" title="擦掉笔迹" hidden>\u232b</button>';
    var pen2 = '<button class="ink-btn" type="button" data-ink-pen="2" aria-pressed="false" title="在这块上手写">\u270e</button>' +
      '<button class="ink-btn ink-clear" type="button" data-ink-clear="2" title="擦掉笔迹" hidden>\u232b</button>';

    var sol = '<div class="c c-sol sol-split" data-sol="' + cid + '">' +
      '<div class="c-h"><span class="t-green">' + esc(L.solution) + "</span>" +
      ' <i class="t-note">打字、贴图，也可以拿笔直接写</i></div>' +
      '<div class="c-b sol-duo">' +
      '<div class="sol-pane mode-' + m1 + '" data-pane="1">' +
      '<div class="pane-seg">' + seg1 + pen1 + "</div>" +
      '<div class="pane-body">' +
      '<div class="pane-text">' + mfHTML(card, "solution", H.solution, "mf-fill") + "</div>" +
      '<div class="pane-image">' + slotHTML(card, "solution", H.blank) + "</div>" +
      '<canvas class="ink-layer" data-ink="' + cid + ':p1"></canvas>' +
      "</div></div>" +
      '<div class="sol-pane mode-' + m2 + '" data-pane="2">' +
      '<div class="pane-seg">' + seg2 + pen2 + "</div>" +
      '<div class="pane-body">' +
      '<div class="pane-text">' + mfHTML(card, "solution2", H.solution, "mf-fill") + "</div>" +
      '<div class="pane-image">' + slotHTML(card, "solution2", H.blank) + "</div>" +
      '<canvas class="ink-layer" data-ink="' + cid + ':p2"></canvas>' +
      "</div></div>" +
      "</div></div>";

    var improve = '<div class="c c-improve">' +
      '<div class="c-h"><span class="t-green">' + esc(L.improve) + "</span></div>" +
      '<div class="c-b">' + mfHTML(card, "improve", H.improve) + "</div></div>";

    var answer = '<div class="c c-answer">' +
      '<div class="c-h">' + esc(L.answer) + "</div>" +
      '<div class="c-b">' + mfHTML(card, "answer", H.answer, "mf-line") + "</div></div>";

    var delBtn = state.cards.length > 1
      ? '<button class="del" data-del="' + cid + '" type="button" title="删除这张">\u00d7</button>'
      : "";

    return '<section class="sheet" data-card="' + cid + '">' + delBtn +
      '<div class="doc-head">' + head + "</div>" +
      '<div class="cols">' +
      '<div class="col left">' + draft + wrong + blank + "</div>" +
      '<div class="col right">' + point + reason + sol + improve + answer + "</div>" +
      "</div></section>";
  }

  /* ---------------- 阅读：屏幕上的卡片 ---------------- */

  function sheetHTMLRead(card, i) {
    var L = READ.labels;
    var H = READ.hints;
    var cid = card.id;

    function box(cls, tone, label, note, body) {
      return '<div class="c ' + cls + '">' +
        '<div class="c-h"><span class="' + tone + '">' + esc(label) + "</span>" +
        (note ? ' <i class="t-note">' + esc(note) + "</i>" : "") +
        '</div><div class="c-b">' + body + "</div></div>";
    }

    var board = box("c-board", "t-blue", L.board[0], L.board[1], slotHTML(card, "board", H.board));
    var blank = box("c-blank", "t-orange", L.blank[0], L.blank[1], slotHTML(card, "blank", H.blank));

    var modeText = card.solMode !== "image";
    var sol = '<div class="c c-sol mode-' + (modeText ? "text" : "image") + '" data-sol="' + cid + '">' +
      '<div class="c-h"><span class="t-green">' + esc(L.sol[0]) + "</span> " +
      '<i class="t-note">' + esc(L.sol[1]) + "</i>" +
      '<span class="seg">' +
      '<button type="button" data-solmode="text"' + (modeText ? ' class="on"' : "") + ">" + esc(READ.solutionModes.text) + "</button>" +
      '<button type="button" data-solmode="image"' + (modeText ? "" : ' class="on"') + ">" + esc(READ.solutionModes.image) + "</button>" +
      "</span></div>" +
      '<div class="c-b">' +
      '<div class="pane pane-text">' + mfHTML(card, "solution", H.sol, "mf-fill") + "</div>" +
      '<div class="pane pane-image">' + slotHTML(card, "solution", H.blank) + "</div>" +
      "</div></div>";

    var cod = box("c-cod", "t-purple", L.cod, "", mfHTML(card, "cod", H.cod));
    var improve = box("c-improve", "t-green", L.improve, "", mfHTML(card, "improve", H.improve));
    var trans = box("c-trans", "t-blue", L.trans, "", mfHTML(card, "trans", H.trans));
    var right = box("c-right", "t-green", L.right, "", mfHTML(card, "right", H.right));
    var wrongopt = box("c-wrongopt", "t-red", L.wrongopt, "", mfHTML(card, "wrongopt", H.wrongopt));
    var vocab = box("c-vocab", "t-orange", L.vocab, "", mfHTML(card, "vocab", H.vocab));

    var delBtn = state.cards.length > 1
      ? '<button class="del" data-del="' + cid + '" type="button" title="删除这张">\u00d7</button>'
      : "";

    return '<section class="sheet sheet-read" data-card="' + cid + '">' + delBtn +
      '<div class="cols">' +
      '<div class="col left">' + board + sol + blank + "</div>" +
      '<div class="col right">' + cod + improve + trans + right + wrongopt + vocab + "</div>" +
      "</div></section>";
  }

  /* ---------------- 解法手写 ---------------- */

  function inkPaint(cv, src) {
    if (!src) { var c0 = cv.getContext("2d"); c0.clearRect(0, 0, cv.width, cv.height); return; }
    var img = new Image();
    img.onload = function () {
      var ctx = cv.getContext("2d");
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
    };
    img.src = src;
  }

  function inkResize(cv, src) {
    var host = cv.parentElement;
    if (!host) return;
    var w = host.clientWidth, h = host.clientHeight;
    if (w < 2 || h < 2) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var nw = Math.max(1, Math.round(w * dpr));
    var nh = Math.max(1, Math.round(h * dpr));
    if (cv.width === nw && cv.height === nh) return;
    cv.width = nw; cv.height = nh;
    inkPaint(cv, src);
  }

  function initInk() {
    var list = pages.querySelectorAll("canvas.ink-layer");
    Array.prototype.forEach.call(list, function (cv) {
      var key = cv.getAttribute("data-ink") || "";
      var i = key.lastIndexOf(":");
      var card = findCard(key.slice(0, i));
      var which = key.slice(i + 1);
      if (!card) return;
      card.ink = card.ink || {};

      inkResize(cv, card.ink[which]);

      if (cv._inkBound) return;
      cv._inkBound = true;

      var drawing = false, last = null;

      function pos(ev) {
        var r = cv.getBoundingClientRect();
        return {
          x: (ev.clientX - r.left) * (cv.width / Math.max(1, r.width)),
          y: (ev.clientY - r.top) * (cv.height / Math.max(1, r.height))
        };
      }

      cv.addEventListener("pointerdown", function (ev) {
        var pane = cv.closest(".sol-pane");
        if (!pane || !pane.classList.contains("inking")) return;
        ev.preventDefault();
        /* 文字写多了这一格会变高，开画前先对齐尺寸，别让笔迹错位 */
        inkResize(cv, card.ink[which]);
        try { cv.setPointerCapture(ev.pointerId); } catch (e) {}
        drawing = true;
        var p = pos(ev);
        last = p;
        var ctx = cv.getContext("2d");
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.strokeStyle = "#1f2a44";
        ctx.fillStyle = "#1f2a44";
        ctx.lineWidth = Math.max(2.2, cv.width * 0.0032);
        ctx.beginPath();
        ctx.arc(p.x, p.y, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      });

      cv.addEventListener("pointermove", function (ev) {
        if (!drawing) return;
        ev.preventDefault();
        var p = pos(ev);
        var ctx = cv.getContext("2d");
        ctx.beginPath();
        ctx.moveTo(last.x, last.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        last = p;
      });

      function finish() {
        if (!drawing) return;
        drawing = false;
        card.ink[which] = cv.toDataURL("image/png");
        card.inkAspect = card.inkAspect || {};
        var host = cv.parentElement;
        if (host && host.clientHeight > 4) {
          card.inkAspect[which] = +(host.clientWidth / host.clientHeight).toFixed(3);
        }
        save();
      }
      cv.addEventListener("pointerup", finish);
      cv.addEventListener("pointercancel", finish);
      cv.addEventListener("pointerleave", finish);

      cv.addEventListener("dblclick", function (ev) { ev.preventDefault(); });
    });
  }

  var inkRz;
  window.addEventListener("resize", function () {
    clearTimeout(inkRz);
    inkRz = setTimeout(function () {
      Array.prototype.forEach.call(pages.querySelectorAll("canvas.ink-layer"), function (cv) {
        var key = cv.getAttribute("data-ink") || "";
        var i = key.lastIndexOf(":");
        var card = findCard(key.slice(0, i));
        if (card) inkResize(cv, (card.ink || {})[key.slice(i + 1)]);
      });
    }, 220);
  });

  function renderAll() {
    pages.innerHTML = state.cards.map(function (c, i) {
      return MODE === "read" ? sheetHTMLRead(c, i) : sheetHTML(c, i);
    }).join("");
    state.cards.forEach(function (c) {
      imgKeys().forEach(function (k) { renderThumbs(c.id + ":" + k); });
    });
    initInk();
  }

  function syncDoc() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-sync="grade"]'), function (n) {
      n.textContent = state.grade;
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-sync="unit"]'), function (n) {
      n.textContent = state.unit;
    });
  }

  function renderPoints() {
    var dl = document.getElementById("pointList");
    if (!dl) return;
    dl.innerHTML = (FORM.points || []).map(function (p) {
      return '<option value="' + esc(p) + '"></option>';
    }).join("");
  }

  /* ---------------- 导出 ---------------- */

  function printSheetMath(card) {
    var L = FORM.labels;

    function imgs(list) {
      if (!list || !list.length) return '<div class="ph">（未贴图）</div>';
      return '<div class="imgs' + (list.length > 1 ? " multi" : "") + '">' +
        list.map(function (s) { return '<img src="' + s + '" alt="">'; }).join("") +
        "</div>";
    }

    function box(html, cls) {
      var h = sanitize(html);
      var txt = plainOf(h).trim();
      if (!txt) return '<div class="val-box empty' + (cls ? " " + cls : "") + '">\u2014</div>';
      return '<div class="val-box' + (cls ? " " + cls : "") + '">' + h + "</div>";
    }

    var picked = (card.reasons || []).map(function (v) {
      var k = v.indexOf("\u00b7");
      return k > 0 ? v.slice(k + 1) : v;
    });
    var checks = picked.length ? picked.join("\u3001") : "\u2014";

    var other = (card.text.reasonOther || "").trim();

    /* 解法两栏，各自可能是文字或图片 */
    function solCell(txtKey, imgKey, inkUrl, ratio) {
      var hasI = (card.images[imgKey] || []).length > 0;
      var hasT = plainOf(card.text[txtKey] || "").trim().length > 0;
      if (!hasI && !hasT && !inkUrl) return '<div class="sol-cell"><div class="val-box empty">\u2014</div></div>';
      var parts = [];
      if (hasT) parts.push(box(card.text[txtKey], "fill"));
      if (hasI) parts.push(imgs(card.images[imgKey]));
      var inner = parts.length > 1
        ? '<div class="sol-stack">' + parts.join("") + "</div>"
        : (parts[0] || '<div class="val-box empty">\u2014</div>');
      if (!inkUrl) return '<div class="sol-cell">' + inner + "</div>";
      return '<div class="sol-cell ink-host">' + inner +
        '<img class="ink-img" src="' + inkUrl + '" alt="">' +
        "</div>";
    }

    var ink = card.ink || {};
    var inkAr = card.inkAspect || {};
    var cellA = solCell("solution", "solution", ink.p1 || "", inkAr.p1);
    var cellB = solCell("solution2", "solution2", ink.p2 || "", inkAr.p2);
    var solBody;
    if (cellA || cellB) {
      solBody = '<div class="sol-duo-print">' + cellA + cellB + "</div>";
    } else {
      solBody = '<div class="sol-duo-print">' +
        '<div class="sol-cell"><div class="val-box empty">\u2014</div></div>' +
        '<div class="sol-cell"><div class="val-box empty">\u2014</div></div>' +
        "</div>";
    }

    return '<section class="sheet">' +
      '<div class="doc-head">' +
      '<span class="doc-f"><span class="doc-k">题目</span><span class="doc-v">' + esc(headText()) + "</span></span>" +
      "</div>" +
      '<div class="cols">' +
      '<div class="col left">' +

      '<div class="c c-draft">' +
      '<div class="c-h"><span class="t-orange">' + esc(L.draft[0]) + '</span> <i class="t-note">' + esc(L.draft[1]) + "</i></div>" +
      '<div class="c-b">' + imgs(card.images.draft) + "</div></div>" +

      '<div class="c c-wrong">' +
      '<div class="c-h"><span class="t-purple">' + esc(L.wrong) + "</span></div>" +
      '<div class="c-b">' + box(card.text.wrong) + "</div></div>" +

      '<div class="c c-blank">' +
      '<div class="c-h"><span class="t-orange">' + esc(L.blank[0]) + '</span> <i class="t-note">' + esc(L.blank[1]) + "</i></div>" +
      '<div class="c-b">' + imgs(card.images.blank) + "</div></div>" +

      "</div>" +
      '<div class="col right">' +

      '<div class="c c-point">' +
      '<div class="c-h"><span class="t-blue">' + esc(L.point) + "</span></div>" +
      '<div class="c-b">' + box(esc(card.text.point)) + "</div></div>" +

      '<div class="c c-reason">' +
      '<div class="c-h"><span class="t-red">' + esc(L.reason) + "</span></div>" +
      '<div class="c-b"><div class="checks cz-print">' + checks + "</div>" +
      (other ? '<div class="other">其他：' + esc(other) + "</div>" : "") +
      "</div></div>" +

      '<div class="c c-sol">' +
      '<div class="c-h"><span class="t-green">' + esc(L.solution) + "</span></div>" +
      '<div class="c-b">' + solBody + "</div></div>" +

      '<div class="c c-improve">' +
      '<div class="c-h"><span class="t-green">' + esc(L.improve) + "</span></div>" +
      '<div class="c-b">' + box(card.text.improve) + "</div></div>" +

      '<div class="c c-answer">' +
      '<div class="c-h">' + esc(L.answer) + "</div>" +
      box(card.text.answer) + "</div>" +

      "</div></div></section>";
  }

  function printSheetRead(card) {
    var L = READ.labels;

    function imgs(list) {
      if (!list || !list.length) return '<div class="ph">（未贴图）</div>';
      return '<div class="imgs' + (list.length > 1 ? " multi" : "") + '">' +
        list.map(function (s) { return '<img src="' + s + '" alt="">'; }).join("") +
        "</div>";
    }

    function box(html, cls) {
      var h = sanitize(html);
      var txt = plainOf(h).trim();
      if (!txt) return '<div class="val-box empty' + (cls ? " " + cls : "") + '">\u2014</div>';
      return '<div class="val-box' + (cls ? " " + cls : "") + '">' + h + "</div>";
    }

    function c(cls, tone, label, note, body) {
      return '<div class="c ' + cls + '">' +
        '<div class="c-h"><span class="' + tone + '">' + esc(label) + "</span>" +
        (note ? ' <i class="t-note">' + esc(note) + "</i>" : "") +
        '</div><div class="c-b">' + body + "</div></div>";
    }

    var hasImg = card.images.solution.length > 0;
    var hasTxt = plainOf(card.text.solution).trim().length > 0;
    var solBody;
    if (card.solMode === "image" && hasImg) solBody = imgs(card.images.solution);
    else if (hasTxt) solBody = box(card.text.solution, "fill");
    else if (hasImg) solBody = imgs(card.images.solution);
    else solBody = '<div class="val-box empty fill">\u2014</div>';

    return '<section class="sheet">' +
      '<div class="cols">' +
      '<div class="col left">' +
      c("c-board", "t-blue", L.board[0], L.board[1], imgs(card.images.board)) +
      '<div class="c c-sol"><div class="c-h"><span class="t-green">' + esc(L.sol[0]) + "</span> " +
      '<i class="t-note">' + esc(L.sol[1]) + '</i></div><div class="c-b">' + solBody + "</div></div>" +
      c("c-blank", "t-orange", L.blank[0], L.blank[1], imgs(card.images.blank)) +
      "</div>" +
      '<div class="col right">' +
      c("c-cod", "t-purple", L.cod, "", box(card.text.cod)) +
      c("c-improve", "t-green", L.improve, "", box(card.text.improve)) +
      c("c-trans", "t-blue", L.trans, "", box(card.text.trans)) +
      c("c-right", "t-green", L.right, "", box(card.text.right)) +
      c("c-wrongopt", "t-red", L.wrongopt, "", box(card.text.wrongopt)) +
      c("c-vocab", "t-orange", L.vocab, "", box(card.text.vocab)) +
      "</div></div></section>";
  }

  /* 按当前模式挑排版 */
  function printSheet(card) {
    return MODE === "read" ? printSheetRead(card) : printSheetMath(card);
  }

  var naturalLayout = true;      /* true = 按内容裁高；空白模板仍用整张 A4 */

  function buildPrint() {
    naturalLayout = true;
    document.getElementById("print-root").innerHTML =
      '<div class="doc natural">' + state.cards.map(printSheet).join("") + "</div>";
  }

  /* 老版的 window.print 路径已彻底移除：导出一律生成文件，不再弹打印框 */

  /* ---------------- 真·PDF（自己写，不弹打印框） ---------------- */

  /* 只有 iPad / iPhone / 安卓手机才走「保存到文件」小卡；
     电脑一律直接下载（鸿蒙电脑带触屏也不能当成平板，否则会弹出系统分享/打印面板） */
  var TOUCH_UI = (function () {
    var ua = navigator.userAgent || "";
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
    if (/Android/.test(ua) && /Mobile/.test(ua) &&
        Math.min(screen.width, screen.height) < 600) return true;
    return false;
  })();

  function jpegOf(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) return reject(new Error("出图失败"));
        var fr = new FileReader();
        fr.onload = function () {
          resolve({
            bytes: new Uint8Array(fr.result),
            cw: canvas.width,
            ch: canvas.height
          });
        };
        fr.onerror = function () { reject(new Error("出图失败")); };
        fr.readAsArrayBuffer(blob);
      }, "image/jpeg", 0.92);
    });
  }

  /* 最小 PDF：每页一张整页 JPEG（A4 竖版） */
  function pdfBlob(jpegs, wPt) {
    var enc = new TextEncoder();
    var parts = [], len = 0, offsets = [];
    function put(str) { var b = enc.encode(str); parts.push(b); len += b.length; }
    function putBytes(u8) { parts.push(u8); len += u8.length; }

    put("%PDF-1.4\n");
    var n = jpegs.length, i, kids = [];
    for (i = 0; i < n; i++) kids.push(String(3 + i * 3) + " 0 R");

    offsets[1] = len; put("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    offsets[2] = len;
    put("2 0 obj\n<< /Type /Pages /Kids [" + kids.join(" ") + "] /Count " + n + " >>\nendobj\n");

    for (i = 0; i < n; i++) {
      var j = jpegs[i];
      var pObj = 3 + i * 3, cObj = pObj + 1, iObj = pObj + 2;
      var hPt = (wPt * j.ch / j.cw).toFixed(2);
      var cs = "q\n" + wPt + " 0 0 " + hPt + " 0 0 cm\n/Im0 Do\nQ\n";

      offsets[pObj] = len;
      put(pObj + " 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + wPt + " " + hPt +
          "] /Resources << /XObject << /Im0 " + iObj + " 0 R >> >> /Contents " + cObj + " 0 R >>\nendobj\n");

      offsets[cObj] = len;
      put(cObj + " 0 obj\n<< /Length " + cs.length + " >>\nstream\n" + cs + "endstream\nendobj\n");

      offsets[iObj] = len;
      put(iObj + " 0 obj\n<< /Type /XObject /Subtype /Image /Width " + j.cw + " /Height " + j.ch +
          " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + j.bytes.length +
          " >>\nstream\n");
      putBytes(j.bytes);
      put("\nendstream\nendobj\n");
    }

    var count = 3 + n * 3, xref = len;
    var x = "xref\n0 " + count + "\n0000000000 65535 f \n";
    for (i = 1; i < count; i++) x += ("0000000000" + offsets[i]).slice(-10) + " 00000 n \n";
    put(x);
    put("trailer\n<< /Size " + count + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");

    return new Blob(parts, { type: "application/pdf" });
  }

  function pdfName() {
    var d = new Date();
    var mm = ("0" + (d.getMonth() + 1)).slice(-2);
    var dd = ("0" + d.getDate()).slice(-2);
    var ce = curEntry();
    var head = (ce && ce.title) ? ce.title : (MODE === "read" ? "阅读错题本" : "数学错题本");
    head = head.replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 40) || "错题本";
    return head + "-" + d.getFullYear() + mm + dd + ".pdf";
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    try {
      var a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      toast("PDF 已保存：" + name, 2600);
    } catch (e) {
      window.open(url, "_blank");
    }
  }

  /* 平板/手机：先给一个「保存」按钮，点了才算用户手势，分享才不被 Safari 拦 */
  /* 保存用的小卡：只在触屏上出现，点了才算手势，系统才允许存文件 */
  function thumbOf(blob) {
    return new Promise(function (resolve) {
      var img = new Image();
      var url = URL.createObjectURL(blob);
      img.onload = function () {
        var w = 260, h = Math.round(img.height * w / img.width);
        var c = document.createElement("canvas");
        c.width = w; c.height = h;
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(""); };
      img.src = url;
    });
  }

  function showSaveSheet(opt) {
    var wrap = document.createElement("div");
    wrap.className = "pdfsheet";
    var preview = opt.preview
      ? '<img class="pdfcard-pv" src="' + opt.preview + '" alt="">'
      : "";
    wrap.innerHTML =
      '<div class="pdfcard" role="dialog" aria-label="已生成">' +
      '<div class="pdfcard-t">' + opt.title + '</div>' +
      '<div class="pdfcard-s">' + opt.sub + '</div>' +
      preview +
      '<button class="btn primary pdfcard-go" type="button">' + (opt.btn || "保存到「文件」") + '</button>' +
      '<button class="btn ghost pdfcard-x" type="button">先不存</button>' +
      '</div>';

    function close() {
      wrap.remove();
      setTimeout(function () {
        (opt.urls || []).forEach(function (u) { URL.revokeObjectURL(u); });
      }, 1500);
    }

    wrap.querySelector(".pdfcard-x").addEventListener("click", close);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });

    wrap.querySelector(".pdfcard-go").addEventListener("click", function () {
      var done = false;
      if (navigator.canShare && opt.files && opt.files.length) {
        try {
          if (navigator.canShare({ files: opt.files })) {
            done = true;
            navigator.share({ files: opt.files, title: opt.title }).then(function () {
              close(); toast("存好了", 1600);
            }).catch(function () {
              if (opt.urls && opt.urls.length) window.open(opt.urls[0], "_blank");
              close();
              toast(opt.hint || "在新页面里长按文件，选「存储到文件」", 3200);
            });
          }
        } catch (e) { done = false; }
      }
      if (!done) {
        if (opt.urls && opt.urls.length) window.open(opt.urls[0], "_blank");
        close();
        toast(opt.hint || "在新页面里长按文件，选「存储到文件」", 3200);
      }
    });

    document.body.appendChild(wrap);
  }

  /* PDF 走分享 */
  function showPDFSheet(blob, name, pages) {
    var url = URL.createObjectURL(blob);
    showSaveSheet({
      title: "PDF 已生成",
      sub: pages + " 页 · A4 · " + name,
      files: [new File([blob], name, { type: "application/pdf" })],
      urls: [url],
      hint: "在新页面里点「分享」→「存储到文件」"
    });
  }
  function savePDF(blob, name, pages) {
    if (TOUCH_UI) showPDFSheet(blob, name, pages);
    else downloadBlob(blob, name);
  }

  function exportPDF(builder) {
    var css, pages;
    busy(true, "准备中…");
    var scale = TOUCH_UI ? 1.8 : 2;

    loadExportCss()
      .then(function (c) { css = c; return collectPages(builder); })
      .then(function (p) {
        pages = p;
        var list = [];
        return pages.reduce(function (chain, page, i) {
          return chain.then(function () {
            busy(true, "生成 " + (i + 1) + "/" + pages.length);
            return rasterize(page, css, scale).then(jpegOf).then(function (j) { list.push(j); });
          });
        }, Promise.resolve()).then(function () { return list; });
      })
      .then(function (list) {
        if (!list.length) throw new Error("没有内容");
        var name = pdfName();
        savePDF(pdfBlob(list, 595.28), name, list.length);
        busy(false);
      })
      .catch(function (e) {
        busy(false);
        alert("PDF 没生成出来：" + (e && e.message ? e.message : e) + "\n刷新一下再试，或者先用「单张图片」。");
      });
  }

  /* 空白模板：一页结构完整但全空的卡片，打印出来手写用 */
  function buildBlank() {
    var blank = {
      id: "blank",
      text: {},
      images: MODE === "read"
        ? { board: [], blank: [], solution: [] }
        : { draft: [], blank: [], solution: [], solution2: [] },
      reasons: [],
      solMode: "text",
      sol2Mode: "text",
      text: { solution2: "" }
    };
    naturalLayout = false;
    document.getElementById("print-root").innerHTML = '<div class="doc">' + printSheet(blank) + "</div>";
  }

  /* ---------------- 数学工具条 ---------------- */

  var mbarFor = null;

  function placeMbar() {
    if (!mbar) return;
    if (MODE !== "math") { mbar.hidden = true; return; }
    mbar.hidden = false;
    var a = document.querySelector(".bar");
    var off = a ? Math.max(0, window.innerHeight - a.getBoundingClientRect().top) : 76;
    mbar.style.bottom = off + 10 + "px";
  }

  function hideMbar() {
    if (mbar) mbar.hidden = true;
    mbarFor = null;
  }

  function afterEdit(ed) {
    var key = ed.getAttribute("data-text");
    if (!key) return;
    var p = key.split(":");
    var card = findCard(p[0]);
    if (!card) return;
    card.text[p[1]] = ed.innerHTML;
    save();
  }

  if (mbar) {
    mbar.addEventListener("mousedown", function (e) { e.preventDefault(); });

    mbar.addEventListener("click", function (e) {
      var b = e.target.closest("[data-ins]");
      if (!b) return;
      insertAtom(b.getAttribute("data-ins"));
    });
  }

  /* ---------------- 事件 ---------------- */

  pages.addEventListener("input", function (e) {
    var t = e.target;

    if (t.classList && t.classList.contains("mf")) {
      afterEdit(t);
      return;
    }

    if (t.dataset && t.dataset.text) {
      var p = t.dataset.text.split(":");
      var card = findCard(p[0]);
      if (card) {
        card.text[p[1]] = t.value;
        save();
      }
      return;
    }

    if (t.dataset && t.dataset.doc) {
      state[t.dataset.doc] = t.value;
      syncDoc();
      save();
    }
  });

  pages.addEventListener("paste", function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains("mf")) return;
    e.preventDefault();
    var txt = ((e.clipboardData || window.clipboardData).getData("text/plain") || "").replace(/\r/g, "");
    var lines = txt.split("\n");
    var frag = document.createDocumentFragment();
    lines.forEach(function (line, i) {
      if (i) frag.appendChild(document.createElement("br"));
      frag.appendChild(document.createTextNode(line));
    });
    var sel = window.getSelection();
    if (!sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    r.deleteContents();
    r.insertNode(frag);
    afterEdit(t);
  });

  pages.addEventListener("focusin", function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains("mf")) {
      mbarFor = t;
      placeMbar();
    }
  });

  pages.addEventListener("focusout", function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains("mf")) return;
    setTimeout(function () {
      var a = document.activeElement;
      if (a && a.classList && a.classList.contains("mf")) return;
      if (mbar && mbar.contains(a)) return;
      hideMbar();
    }, 120);
  });

  window.addEventListener("scroll", function () {
    if (mbarFor) placeMbar();
  }, { passive: true });

  pages.addEventListener("change", function (e) {
    var sel = e.target.closest ? e.target.closest("[data-pick]") : null;
    if (!sel) return;
    state[sel.getAttribute("data-pick")] = sel.value;
    save();
    if (sel.getAttribute("data-pick") === "srcType") renderAll();
  });

  pages.addEventListener("click", function (e) {
    var sb = e.target.closest("[data-solmode]");
    if (sb) {
      var cardEl = sb.closest("[data-sol]");
      var card = findCard(cardEl.getAttribute("data-sol"));
      if (!card) return;
      var mode = sb.getAttribute("data-solmode");
      var pane = sb.closest(".sol-pane");

      if (pane) {
        var which = pane.getAttribute("data-pane");
        if (which === "2") card.sol2Mode = mode;
        else card.solMode = mode;
        pane.classList.remove("mode-text", "mode-image");
        pane.classList.add("mode-" + mode);
        Array.prototype.forEach.call(pane.querySelectorAll("[data-solmode]"), function (b) {
          b.classList.toggle("on", b.getAttribute("data-solmode") === mode);
        });
      } else {
        card.solMode = mode;
        cardEl.classList.remove("mode-text", "mode-image");
        cardEl.classList.add("mode-" + mode);
        Array.prototype.forEach.call(cardEl.querySelectorAll("[data-solmode]"), function (b) {
          b.classList.toggle("on", b.getAttribute("data-solmode") === mode);
        });
      }
      save();
      return;
    }

    var pen = e.target.closest("[data-ink-pen]");
    if (pen) {
      var paneEl = pen.closest(".sol-pane");
      if (paneEl) {
        var on = !paneEl.classList.contains("inking");
        paneEl.classList.toggle("inking", on);
        pen.setAttribute("aria-pressed", on ? "true" : "false");
        pen.classList.toggle("on", on);
        var clr = paneEl.querySelector("[data-ink-clear]");
        if (clr) clr.hidden = !on;
        if (on) {
          var inp = paneEl.querySelector(".mf");
          if (inp) inp.blur();
        }
      }
      return;
    }

    var inkClr = e.target.closest("[data-ink-clear]");
    if (inkClr) {
      var paneC = inkClr.closest(".sol-pane");
      var cvC = paneC ? paneC.querySelector("canvas.ink-layer") : null;
      if (cvC) {
        var keyC = cvC.getAttribute("data-ink");
        var iC = keyC.lastIndexOf(":");
        var cardC = findCard(keyC.slice(0, iC));
        var whichC = keyC.slice(iC + 1);
        var ctxC = cvC.getContext("2d");
        ctxC.clearRect(0, 0, cvC.width, cvC.height);
        if (cardC) {
          cardC.ink = cardC.ink || {};
          cardC.ink[whichC] = "";
          save();
        }
      }
      return;
    }

    var del = e.target.closest("[data-del]");
    if (del) {
      var id = del.getAttribute("data-del");
      if (confirm("删除这一张错题卡？")) {
        state.cards = state.cards.filter(function (c) { return c.id !== id; });
        renderAll();
        save();
      }
      return;
    }

    var add = e.target.closest(".thumb-add");
    if (add) {
      pendingSlot = add.getAttribute("data-add");
      activeSlot = pendingSlot;
      fileInput.click();
      return;
    }

    var td = e.target.closest(".thumb-del");
    if (td) {
      e.stopPropagation();
      removeImage(td.getAttribute("data-card") + ":" + td.getAttribute("data-slot"),
        parseInt(td.getAttribute("data-i"), 10));
      return;
    }

    var slot = e.target.closest(".slot");
    if (slot && !slot.classList.contains("has")) {
      pendingSlot = slot.getAttribute("data-slot");
      activeSlot = pendingSlot;
      fileInput.click();
    }
  });

  var KEY_RE = /(?:^|[^\w]|\d)(sqrt|cbrt|pi|theta|alpha|beta|delta|le|ge|ne|approx|times|div|pm|deg|infty|angle|perp|parallel)$/;

  function doConvert(ed, node, start, word, follow) {
    if (!node || !node.isConnected) return;
    var end = Math.min(node.data.length, start + word.length);
    if (end <= start) return;

    var r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    r.deleteContents();

    var a = buildAtom(SYMBOLS[word] || word);
    r.insertNode(a.node);

    if (follow) {
      /* 关键字后面跟的是运算符：光标放到原子后面，再补上那个字符 */
      caretAfter(a.node);
      var sel = window.getSelection();
      if (sel.rangeCount) {
        var tn = document.createTextNode(follow);
        sel.getRangeAt(0).insertNode(tn);
        setCaret(tn, true);
      }
    } else {
      var cn = a.caret ? (a.caret.firstChild || a.caret) : a.node;
      setCaret(cn, true);
      setTimeout(function () {
        if (cn.isConnected) setCaret(cn, true);
      }, 0);
    }

    afterEdit(ed);
  }

  pages.addEventListener("beforeinput", function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains("mf")) return;
    if (e.inputType !== "insertText" || !e.data) return;

    var sel = window.getSelection();
    if (!sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    if (!r.collapsed) return;

    var node = r.startContainer;
    if (node.nodeType !== 3) return;

    var before = node.data.slice(0, r.startOffset);
    var ch = e.data;

    /* 斜杠：把前面的数字/字母变成分子，光标跳进分母（Desmos 那种） */
    if (ch === "/") {
      var tok = /([A-Za-z0-9.π]+)$/.exec(before);
      if (!tok) return;
      e.preventDefault();
      var st = r.startOffset - tok[1].length;
      var cut = document.createRange();
      cut.setStart(node, st);
      cut.setEnd(node, r.startOffset);
      cut.deleteContents();

      var frac = document.createElement("span");
      frac.className = "frac";
      var num = document.createElement("span");
      num.className = "num";
      num.textContent = tok[1];
      var den = document.createElement("span");
      den.className = "den";
      den.textContent = ZW;
      frac.appendChild(num);
      frac.appendChild(den);
      cut.insertNode(frac);
      setCaret(den.firstChild, true);
      afterEdit(t);
      return;
    }

    if (/^[A-Za-z0-9]$/.test(ch)) {
      /* 刚打完关键字的最后一个字母：只有 sqrt / cbrt 打完立刻变，
         其它词（pi / perp / times…）等空格或运算符再变，
         否则 "perpendicular" 会被拆成 "⊥endicular" */
      var m1 = (before + ch).match(KEY_RE);
      if (!m1) return;
      if (m1[1] !== "sqrt" && m1[1] !== "cbrt") return;
      e.preventDefault();
      doConvert(t, node, r.startOffset + 1 - m1[1].length, m1[1], "");
      return;
    }

    /* 空格 / 运算符 / 括号：先把前面的关键字换成符号 */
    var m2 = before.match(KEY_RE);
    if (!m2) return;
    e.preventDefault();
    doConvert(t, node, r.startOffset - m2[1].length, m2[1], ch === "(" ? "" : ch);
  });

  pages.addEventListener("keydown", function (e) {
    var t = e.target;

    if (t.classList && t.classList.contains("mf")) {
      var sel = window.getSelection();
      var atom = null;
      if (sel.rangeCount) atom = atomAround(sel.getRangeAt(0).startContainer, t);

      var fr = fracAround(sel.rangeCount ? sel.getRangeAt(0).startContainer : null, t);
      if (fr && e.key === "Backspace") {
        var den = fr.querySelector(".den");
        if (den && !den.textContent.replace(/\u200b/g, "")) {
          e.preventDefault();
          var numEl = fr.querySelector(".num");
          var tn = document.createTextNode((numEl ? numEl.textContent : "") + "/");
          fr.parentNode.replaceChild(tn, fr);
          setCaret(tn, true);
          afterEdit(t);
          return;
        }
      }

      if (atom) {
        if (e.key === " " || e.key === "Spacebar") {
          e.preventDefault();
          /* 根号还空着的时候按空格不算结束，省得手滑就跳出去 */
          if ((atom.textContent || "").replace(/\u200b/g, "").length) {
            exitAtom(atom, true);
            afterEdit(t);
          }
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          exitAtom(atom, false);
          lineBreak();
          afterEdit(t);
          return;
        }
      } else if (e.key === "^" || e.key === "_") {
        e.preventDefault();
        insertAtom(e.key === "^" ? "sup" : "sub");
        return;
      }
    }

    var slot = e.target.closest && e.target.closest(".slot");
    if (slot && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      if (!slot.classList.contains("has")) {
        pendingSlot = slot.getAttribute("data-slot");
        activeSlot = pendingSlot;
        fileInput.click();
      }
    }
  });

  pages.addEventListener("click", function (e) {
    var more = e.target.closest ? e.target.closest("[data-czmore]") : null;
    if (more) {
      var mc = findCard(more.getAttribute("data-czmore"));
      if (mc) { mc._czAll = !mc._czAll; renderAll(); }
      return;
    }
    var b = e.target.closest ? e.target.closest("[data-cause]") : null;
    if (!b) return;
    e.preventDefault();
    var card = findCard(b.getAttribute("data-cause"));
    if (!card) return;
    var val = b.getAttribute("data-val");
    var alt = b.getAttribute("data-alt");
    var had = false;
    for (var i = card.reasons.length - 1; i >= 0; i--) {
      if (card.reasons[i] === val || (alt && card.reasons[i] === alt)) {
        card.reasons.splice(i, 1);
        had = true;
      }
    }
    if (!had) card.reasons.push(val);
    b.classList.toggle("on", !had);
    save();
    if (czPanel && !czPanel.hidden) renderCauseStats();
  });

  pages.addEventListener("change", function (e) {
    var r = e.target;
    if (!r.dataset || !r.dataset.reason) return;
    var card = findCard(r.dataset.reason);
    if (!card) return;
    var i = card.reasons.indexOf(r.value);
    if (r.checked && i < 0) card.reasons.push(r.value);
    if (!r.checked && i >= 0) card.reasons.splice(i, 1);
    save();
  });

  pages.addEventListener("dragover", function (e) {
    var s = e.target.closest && e.target.closest(".slot");
    if (s) { e.preventDefault(); s.classList.add("is-over"); }
  });

  pages.addEventListener("dragleave", function (e) {
    var s = e.target.closest && e.target.closest(".slot");
    if (s) s.classList.remove("is-over");
  });

  pages.addEventListener("drop", function (e) {
    var s = e.target.closest && e.target.closest(".slot");
    if (!s) return;
    e.preventDefault();
    s.classList.remove("is-over");
    addFiles(s.getAttribute("data-slot"), e.dataTransfer.files);
  });

  document.addEventListener("paste", function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains("mf")) return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    var files = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === "file" && /^image\//.test(items[i].type)) {
        var f = items[i].getAsFile();
        if (f) files.push(f);
      }
    }
    if (!files.length) return;
    e.preventDefault();

    if (importPanel && !importPanel.hidden) { importFiles(files); return; }

    var target = activeSlot;
    if (!target) {
      var first = document.querySelector(".slot");
      if (!first) return;
      target = first.getAttribute("data-slot");
    }
    addFiles(target, files);
  });

  fileInput.addEventListener("change", function () {
    addFiles(pendingSlot, fileInput.files);
    fileInput.value = "";
  });

  document.getElementById("addBtn").addEventListener("click", function () {
    var box = document.getElementById("pageCount");
    var n = parseInt(box.value, 10);
    if (!n || n < 1) n = 1;
    if (n > 30) n = 30;
    box.value = n;

    hideMbar();
    for (var i = 0; i < n; i++) state.cards.push(emptyCard());
    renderAll();
    save();

    var sheets = document.querySelectorAll(".sheet");
    if (sheets.length) sheets[sheets.length - 1].scrollIntoView({ behavior: "smooth", block: "start" });
  });

  document.getElementById("clearBtn").addEventListener("click", function () {
    if (!confirm("清空所有内容？这一步不能撤销。")) return;
    hideMbar();
    pendingSaved = null;
    if (resumeBar) resumeBar.hidden = true;
    state = defaultState();
    try { localStorage.removeItem(storeKey()); } catch (e) {}
    persist();
    renderAll();
    window.scrollTo({ top: 0 });
  });

  /* ---------------- 继续上次的草稿 ---------------- */

  var resumeBar = document.getElementById("resumeBar");

  function showResume() {
    if (!pendingSaved || !resumeBar) return;
    document.getElementById("resumeN").textContent = String(pendingSaved.cards.length);
    resumeBar.hidden = false;
    try { if ("scrollRestoration" in history) history.scrollRestoration = "manual"; } catch (e) {}
    window.scrollTo({ top: 0 });
    setTimeout(function () { window.scrollTo({ top: 0 }); }, 120);
  }

  if (resumeBar) {
    document.getElementById("resumeGo").addEventListener("click", function () {
      if (!pendingSaved) return;
      if (hasContent(state) && !confirm("现在这张上写了东西，换成上次的草稿会被覆盖，继续吗？")) return;
      state = pendingSaved;
      pendingSaved = null;
      resumeBar.hidden = true;
      renderAll();
      save();
      window.scrollTo({ top: 0 });
    });

    document.getElementById("resumeDrop").addEventListener("click", function () {
      pendingSaved = null;
      resumeBar.hidden = true;
      try { localStorage.removeItem(storeKey()); } catch (e) {}
      renderAll();
    });
  }

  /* ---------------- 地址路由：/home /math /reading ---------------- */

  var ROOT = window.__ROOT || "";

  function routeNow() {
    var p = location.pathname;
    if (ROOT && p.indexOf(ROOT) === 0) p = p.slice(ROOT.length);
    p = p.replace(/\/+$/, "");
    var mm = /[?&]id=([^&]*)/.exec(location.search);
    var id = mm ? decodeURIComponent(mm[1]) : null;
    var v = p === "/math" ? "math" : p === "/reading" ? "reading" : p === "/home" ? "home" : "";
    return { v: v, id: id };
  }

  function routePath(v, id) {
    return ROOT + "/" + v + (id ? "?id=" + encodeURIComponent(id) : "");
  }

  function go(v, id) {
    var url = routePath(v, id);
    try {
      if (location.pathname + location.search === url) return;
      history.pushState({ v: v, id: id || null }, "", url);
    } catch (e) {}
  }

  function viewName() { return MODE === "read" ? "reading" : "math"; }

  /* 当前编辑的是哪道题，地址栏跟着走，刷新/换设备回来还是这一道 */
  function syncUrl() {
    try { history.replaceState({ v: viewName(), id: CURID }, "", routePath(viewName(), CURID)); } catch (e) {}
  }

  function enterModeFresh(m) {
    hideMbar();
    openPanel(false);
    MODE = m;
    try { localStorage.setItem(MODE_STORE, m); } catch (e) {}
    memStates = { math: null, read: null };
    applyModeChrome();
    state = defaultState();
    dirty = false;
    CURID = null;
    setTitleUI(true);
    renderAll();
    if (homeEl) homeEl.hidden = true;
    autoDesmos();
    window.scrollTo(0, 0);
  }

  function applyRoute(r) {
    if (!r || r.v === "home" || !r.v) {
      goHome(true);
      if (r && !r.v) {
        try { history.replaceState({}, "", routePath("home")); } catch (e) {}
      }
      return;
    }
    var m = r.v === "reading" ? "read" : "math";
    if (r.id && entryOf(r.id)) { openEntry(r.id, true); return; }
    /* 没指定就只有两种可能：这条链接是新开的，或者题被删了 */
    var last = null;
    for (var i = 0; i < lib.items.length; i++) {
      var it = lib.items[i];
      if (!it.isNew && (it.mode === "read") === (m === "read")) {
        if (!last || it.updated > last.updated) last = it;
      }
    }
    if (last && !r.id) openEntry(last.id, true);
    else enterModeFresh(m);
  }

  /* ---------------- 模式：数学 / 阅读 ---------------- */

  var homeEl = document.getElementById("home");

  function applyModeChrome() {
    document.body.classList.toggle("mode-read", MODE === "read");
    var dl = document.getElementById("pointList");
    if (dl) dl.style.display = MODE === "read" ? "none" : "";
  }

  var memStates = { math: null, read: null };

  function switchMode(m) {
    if (m !== "read") m = "math";
    if (m === MODE) return;
    hideMbar();
    memStates[MODE] = state;
    MODE = m;
    try { localStorage.setItem(MODE_STORE, m); } catch (e) {}
    pendingSaved = null;
    if (resumeBar) resumeBar.hidden = true;
    applyModeChrome();
    if (memStates[MODE]) {
      state = memStates[MODE];
    } else {
      load(true);
    }
    renderAll();
    showResume();
    window.scrollTo(0, 0);
  }

  function enterMode(m) {
    hideMbar();
    openPanel(false);
    if (m !== MODE) {
      switchMode(m);
    } else {
      applyModeChrome();
      renderAll();
      showResume();
    }
    if (homeEl) homeEl.hidden = true;
    go(m === "read" ? "reading" : "math", CURID);
    autoDesmos();
    window.scrollTo(0, 0);
  }

  function goHome(silent) {
    hideMbar();
    openPanel(false);
    closeLib();
    if (titleWrap) titleWrap.hidden = true;
    if (exportMenu) exportMenu.hidden = true;
    if (homeEl) homeEl.hidden = false;
    updateCzCount();
    if (!silent) go("home");
    window.scrollTo(0, 0);
  }

  if (homeEl) {
    homeEl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-enter]") : null;
      if (!b) return;
      newEntry(b.getAttribute("data-enter"));
    });
  }

  var backBtn = document.getElementById("backBtn");
  if (backBtn) backBtn.addEventListener("click", function () { goHome(); });

  var saveBtn = document.getElementById("saveBtn");
  if (saveBtn) {
    saveBtn.addEventListener("click", function () {
      hideMbar();
      if (exportMenu) exportMenu.hidden = true;
      persist();
      var old = saveBtn.textContent;
      saveBtn.textContent = "已保存";
      saveBtn.classList.add("done");
      clearTimeout(saveBtn._t);
      saveBtn._t = setTimeout(function () {
        saveBtn.textContent = old;
        saveBtn.classList.remove("done");
      }, 1400);
    });
  }

  var exportBtn = document.getElementById("exportBtn");
  var exportMenu = document.getElementById("exportMenu");

  exportBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    hideMbar();
    exportMenu.hidden = !exportMenu.hidden;
  });

  exportMenu.addEventListener("click", function (e) {
    var b = e.target.closest("[data-mode]");
    if (!b) return;
    e.stopPropagation();
    exportMenu.hidden = true;
    var mode = b.getAttribute("data-mode");
    if (mode === "pdf") exportPDF();
    else if (mode === "png") exportImages();
    else if (mode === "long") exportLong();
    else if (mode === "blank") exportPDF(buildBlank);
  });

  document.addEventListener("click", function () {
    if (exportMenu) exportMenu.hidden = true;
    if (lookPanel && !lookPanel.hidden) openPanel(false);
  });

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (exportMenu) exportMenu.hidden = true;
    if (lookPanel && !lookPanel.hidden) { openPanel(false); return; }
    if (czPanel && !czPanel.hidden) { openCz(false); return; }
    if (splitOpen) closeDesmos();
  });

  /* ---------------- 外观：模板 / 字体 / 字号 / 颜色 ---------------- */

  var LOOK_STORE = "cuoti:look:v1";

  var TEMPLATES = [
    { id: "beige", name: "米色纸", card: "#fdf6e7", line: "#eadcc3", fieldLine: "#e3d6bc", slot: "#fffdf8" },
    { id: "white", name: "纯白", card: "#ffffff", line: "#e4e1da", fieldLine: "#e8e6e0", slot: "#fdfdfd" },
    { id: "mist", name: "淡青", card: "#edf4f3", line: "#cfe0db", fieldLine: "#d8e6e2", slot: "#f8fbfa" },
    { id: "grey", name: "暖灰", card: "#f4f2ee", line: "#ddd8cf", fieldLine: "#e3ded6", slot: "#faf9f6" }
  ];

  var FONTS = [
    { id: "sys", name: "默认", css: '-apple-system, BlinkMacSystemFont, "Segoe UI", "HarmonyOS Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif' },
    { id: "hei", name: "黑体", css: '"Heiti SC", "STHeiti", "SimHei", "黑体", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif' },
    { id: "song", name: "宋体", css: '"Songti SC", "STSong", "SimSun", "宋体", "Noto Serif SC", "Noto Serif CJK SC", serif' },
    { id: "kai", name: "楷体", css: '"Kaiti SC", "STKaiti", "KaiTi", "KaiTi_GB2312", "楷体", "AR PL UKai CN", serif' },
    { id: "fang", name: "仿宋", css: '"FangSong", "STFangsong", "FangSong_GB2312", "仿宋", "Noto Serif CJK SC", serif' },
    { id: "mono", name: "等宽", css: '"SFMono-Regular", Consolas, "Courier New", monospace' }
  ];

  var INKS = [
    { id: "ink", name: "墨黑", color: "#1a1a1a" },
    { id: "navy", name: "藏蓝", color: "#1c3a63" },
    { id: "brown", name: "深棕", color: "#5a4030" },
    { id: "graph", name: "石墨", color: "#4a4a4a" },
    { id: "moss", name: "墨绿", color: "#1f4437" }
  ];

  var LOOK = { tpl: "beige", font: "sys", size: 100, ink: "ink", auto: true };

  function pick(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0];
  }

  function loadLook() {
    try {
      var raw = localStorage.getItem(LOOK_STORE);
      if (raw) {
        var o = JSON.parse(raw) || {};
        LOOK.tpl = pick(TEMPLATES, o.tpl).id;
        LOOK.font = pick(FONTS, o.font).id;
        LOOK.ink = pick(INKS, o.ink).id;
        var n = parseInt(o.size, 10);
        LOOK.size = n && n >= 90 && n <= 125 ? n : 100;
        LOOK.auto = o.auto !== false;
      }
    } catch (e) { /* 读不到就按默认来 */ }
  }

  function saveLook() {
    try { localStorage.setItem(LOOK_STORE, JSON.stringify(LOOK)); } catch (e) {}
  }

  /* 导出时要用同一套变量，所以拼成字符串 */
  function lookCss() {
    var t = pick(TEMPLATES, LOOK.tpl), f = pick(FONTS, LOOK.font), k = pick(INKS, LOOK.ink);
    return "--card:" + t.card +
      ";--card-line:" + t.line +
      ";--field-line:" + t.fieldLine +
      ";--ink:" + k.color +
      ";--fs:" + (LOOK.size / 100) +
      ";--ck-cols:" + (LOOK.size >= 110 ? 2 : 3) +
      ";--doc-font:" + f.css + ";";
  }

  function applyLook() {
    var t = pick(TEMPLATES, LOOK.tpl), f = pick(FONTS, LOOK.font), k = pick(INKS, LOOK.ink);
    var root = document.documentElement.style;
    root.setProperty("--card", t.card);
    root.setProperty("--card-line", t.line);
    root.setProperty("--field-line", t.fieldLine);
    root.setProperty("--ink", k.color);
    root.setProperty("--fs", String(LOOK.size / 100));
    root.setProperty("--ck-cols", LOOK.size >= 110 ? "2" : "3");
    root.setProperty("--slot", t.slot);
    root.setProperty("--doc-font", f.css);
    syncLookUI();
    saveLook();
  }

  var tplRow = document.getElementById("tplRow");
  var fontRow = document.getElementById("fontRow");
  var inkRow = document.getElementById("inkRow");
  var fsRange = document.getElementById("fsRange");
  var fsVal = document.getElementById("fsVal");

  function buildLookUI() {
    tplRow.innerHTML = TEMPLATES.map(function (t) {
      return '<button type="button" class="tpl" data-tpl="' + t.id + '">' +
        '<span class="tpl-sw" style="background:' + t.card + ';--sw-line:' + t.line + '"></span>' +
        "<span>" + t.name + "</span></button>";
    }).join("");

    fontRow.innerHTML = FONTS.map(function (f) {
      return '<button type="button" class="opt" data-font="' + f.id + '" style="font-family:' +
        f.css.replace(/"/g, "&quot;") + '">' + f.name + "</button>";
    }).join("");

    inkRow.innerHTML = INKS.map(function (k) {
      return '<button type="button" class="ink" data-ink="' + k.id + '" title="' + k.name +
        '" aria-label="' + k.name + '" style="background:' + k.color + '"></button>';
    }).join("");

    fsRange.value = LOOK.size;
    var autoBox = document.getElementById("autoResume");
    if (autoBox) autoBox.checked = LOOK.auto;
    syncLookUI();
  }

  function syncLookUI() {
    if (!tplRow) return;
    [].forEach.call(tplRow.children, function (b) {
      b.classList.toggle("on", b.getAttribute("data-tpl") === LOOK.tpl);
    });
    [].forEach.call(fontRow.children, function (b) {
      b.classList.toggle("on", b.getAttribute("data-font") === LOOK.font);
    });
    [].forEach.call(inkRow.children, function (b) {
      b.classList.toggle("on", b.getAttribute("data-ink") === LOOK.ink);
    });
    fsVal.textContent = LOOK.size + "%";
  }

  var setBtn = document.getElementById("setBtn");
  var lookPanel = document.getElementById("lookPanel");

  function openPanel(on) {
    lookPanel.hidden = !on;
    setBtn.setAttribute("aria-expanded", on ? "true" : "false");
    if (on) hideMbar();
  }

  setBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    openPanel(lookPanel.hidden);
  });

  document.getElementById("panelClose").addEventListener("click", function () {
    openPanel(false);
  });

  lookPanel.addEventListener("click", function (e) {
    e.stopPropagation();
    var t = e.target.closest("[data-tpl]");
    var f = e.target.closest("[data-font]");
    var k = e.target.closest("[data-ink]");
    if (t) { LOOK.tpl = t.getAttribute("data-tpl"); applyLook(); }
    else if (f) { LOOK.font = f.getAttribute("data-font"); applyLook(); }
    else if (k) { LOOK.ink = k.getAttribute("data-ink"); applyLook(); }
  });

  var autoBox = document.getElementById("autoResume");
  if (autoBox) {
    autoBox.addEventListener("change", function () {
      LOOK.auto = !!autoBox.checked;
      saveLook();
    });
  }

  fsRange.addEventListener("input", function () {
    LOOK.size = parseInt(fsRange.value, 10) || 100;
    applyLook();
  });

  /* ---------------- Desmos（左右分栏） ---------------- */

  var DESMOS_URL = "https://www.desmos.com/testing/collegeboard/graphing?lang=en";
  var SPLIT_STORE = "cuoti:split:v1";
  var SPLIT_OPEN = "cuoti:splitopen:v1";   /* 分屏是不是开着，刷新后照旧 */

  var desmosPane = document.getElementById("desmosPane");
  var desmosFrame = document.getElementById("desmosFrame");
  var splitBar = document.getElementById("splitBar");

  var splitOpen = false;
  var split = { w: 0.56, h: 0.52 };   /* 左右分栏记宽度比例，上下分栏记高度比例 */

  function loadSplit() {
    try {
      var o = JSON.parse(localStorage.getItem(SPLIT_STORE) || "{}");
      if (o && o.w > 0.2 && o.w < 0.9) split.w = o.w;
      if (o && o.h > 0.2 && o.h < 0.9) split.h = o.h;
    } catch (e) {}
  }

  function saveSplit() {
    try { localStorage.setItem(SPLIT_STORE, JSON.stringify(split)); } catch (e) {}
  }

  function splitVertical() {
    return window.innerWidth < 760;
  }

  function applySplit() {
    var body = document.body;
    body.classList.toggle("split", splitOpen && !splitVertical());
    body.classList.toggle("splitv", splitOpen && splitVertical());
    if (!splitOpen) {
      document.documentElement.style.removeProperty("--split-w");
      document.documentElement.style.removeProperty("--split-h");
      body.classList.remove("split-narrow");
      return;
    }
    if (splitVertical()) {
      var h = Math.round(window.innerHeight * split.h);
      document.documentElement.style.setProperty("--split-h", h + "px");
      body.classList.remove("split-narrow");
    } else {
      var w = Math.round(window.innerWidth * split.w);
      document.documentElement.style.setProperty("--split-w", w + "px");
      body.classList.toggle("split-narrow", w < 700);
    }
  }

  function openDesmos() {
    if (!desmosFrame.getAttribute("src") || desmosFrame.getAttribute("src") === "about:blank") {
      desmosFrame.src = DESMOS_URL;
    }
    var saved = null;
    try { saved = localStorage.getItem(SPLIT_STORE); } catch (e) {}
    if (!saved) {
      /* 第一次打开：让 Desmos 至少留出 520px，别把它挤坏 */
      if (splitVertical()) {
        split.h = 0.55;
      } else {
        var f = (window.innerWidth - 520) / window.innerWidth;
        split.w = Math.min(0.66, Math.max(0.34, f));
      }
    }
    splitOpen = true;
    try { localStorage.setItem(SPLIT_OPEN, "1"); } catch (e) {}
    openPanel(false);
    hideMbar();
    applySplit();
  }

  function closeDesmos() {
    splitOpen = false;
    try { localStorage.setItem(SPLIT_OPEN, "0"); } catch (e) {}
    applySplit();
  }

  /* 上次开着分屏，进到数学/阅读界面就自动开回来（首页不开，省得白加载） */
  function autoDesmos() {
    if (splitOpen) return;
    if (!homeEl || !homeEl.hidden) return;
    var on = false;
    try { on = localStorage.getItem(SPLIT_OPEN) === "1"; } catch (e) {}
    if (on) openDesmos();
  }

  document.getElementById("desmosBtn").addEventListener("click", openDesmos);
  var barDesmos = document.getElementById("barDesmos");
  if (barDesmos) {
    barDesmos.addEventListener("click", function () {
      hideMbar();
      var menu = document.getElementById("exportMenu");
      if (menu) menu.hidden = true;
      openDesmos();
    });
  }
  document.getElementById("desmosClose").addEventListener("click", closeDesmos);

  /* 拖动中间那条线调比例 */

  var dragging = false;

  function onDrag(e) {
    if (!dragging || !splitOpen) return;
    if (splitVertical()) {
      var h = e.clientY / window.innerHeight;
      split.h = Math.min(0.82, Math.max(0.22, h));
    } else {
      var w = e.clientX / window.innerWidth;
      split.w = Math.min(0.82, Math.max(0.22, w));
    }
    applySplit();
  }

  var dragShield = document.getElementById("dragShield");

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (splitBar) splitBar.classList.remove("on");
    if (dragShield) dragShield.classList.remove("on");
    document.body.style.userSelect = "";
    saveSplit();
  }

  if (splitBar) {
    splitBar.addEventListener("pointerdown", function (e) {
      if (!splitOpen) return;
      dragging = true;
      splitBar.classList.add("on");
      if (dragShield) dragShield.classList.add("on");
      document.body.style.userSelect = "none";
      e.preventDefault();
    });
  }

  if (dragShield) {
    dragShield.addEventListener("pointermove", onDrag);
    dragShield.addEventListener("pointerup", endDrag);
    dragShield.addEventListener("pointercancel", endDrag);
    dragShield.addEventListener("mousemove", function (e) { if (dragging) onDrag(e); });
    dragShield.addEventListener("mouseup", endDrag);
    dragShield.addEventListener("touchmove", function (e) {
      if (!dragging) return;
      if (e.touches && e.touches[0]) onDrag({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
      e.preventDefault();
    }, { passive: false });
    dragShield.addEventListener("touchend", endDrag);
  }

  window.addEventListener("resize", function () { if (splitOpen) applySplit(); });

  /* ---------------- 出图：单页 PNG / 长图 ---------------- */

  var EXPORT_W = 794;                       /* A4 宽 @96dpi */
  var PAD = (10 / 25.4) * 96;               /* 10mm */
  var A4H = (297 / 25.4) * 96;              /* A4 高 */

  var exportCss = null;

  function fetchCss(href, tries) {
    return fetch(href, { cache: "no-cache" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      })
      .then(function (t) {
        if (t.indexOf(".doc") < 0) throw new Error("样式内容异常");
        return t;
      })
      .catch(function (e) {
        if (tries <= 0) throw e;
        return new Promise(function (res) { setTimeout(res, 800); })
          .then(function () { return fetchCss(href, tries - 1); });
      });
  }

  function loadExportCss() {
    if (exportCss) return Promise.resolve(exportCss);
    var link = document.querySelector('link[href*="print.css"]');
    var href = link ? link.href : "print.css";
    return fetchCss(href, 2).then(function (t) {
      exportCss = t;
      return t;
    });
  }

  /* 把 blob: 图片换成 data:，否则 SVG 画布里读不到（跨源被拦） */
  function inlineImages(root) {
    var imgs = Array.prototype.slice.call(root.querySelectorAll("img"));
    return Promise.all(imgs.map(function (im) {
      var src = im.getAttribute("src") || "";
      if (!/^blob:/.test(src)) return Promise.resolve();
      return fetch(src)
        .then(function (r) { return r.blob(); })
        .then(function (bl) {
          return new Promise(function (res) {
            var fr = new FileReader();
            fr.onload = function () { im.setAttribute("src", fr.result); res(); };
            fr.onerror = function () { res(); };
            fr.readAsDataURL(bl);
          });
        })
        .catch(function () {});
    }));
  }

  function everyCardBlank() {
    if (!state.cards.length) return true;
    for (var i = 0; i < state.cards.length; i++) {
      if (!cardIsBlank(state.cards[i])) return false;
    }
    return true;
  }

  function collectPages(builder) {
    (builder || buildPrint)();
    var root = document.getElementById("print-root");
    root.classList.add("measuring");

    return inlineImages(root).then(function () {
      var imgs = Array.prototype.slice.call(root.querySelectorAll("img"));
      var waits = imgs.map(function (im) {
        if (im.complete && im.naturalWidth) return Promise.resolve();
        return new Promise(function (r) { im.onload = r; im.onerror = r; });
      });
      return Promise.all(waits);
    }).then(function () {
      var sheets = Array.prototype.slice.call(root.querySelectorAll(".sheet"));
      var pages = sheets.map(function (sh) {
        var raw = sh.getBoundingClientRect().height;
        if (naturalLayout) {
          var cols = sh.querySelectorAll(".col");
          var mh = 0;
          Array.prototype.forEach.call(cols, function (c) {
            mh = Math.max(mh, c.getBoundingClientRect().height);
          });
          raw = Math.max(mh, raw);
          var h = Math.max(Math.ceil(raw) + 10, 440);
          var hc = Math.ceil(sh.getBoundingClientRect().height);
          h = Math.max(hc, Math.ceil(mh)) + 10;
          /* 阅读的空模板给整张纸方便打印；已经有内容的按内容裁高，别留一截空白 */
          if (MODE === "read" && everyCardBlank()) h = Math.max(h, A4H - PAD * 2);
          return { node: sh, h: h };
        }
        return { node: sh, h: Math.ceil(Math.max(raw, A4H - PAD * 2)) };
      });
      root.classList.remove("measuring");
      return pages;
    });
  }

  function rasterize(page, css, scale) {
    var W = EXPORT_W;
    var H = Math.ceil(page.h + PAD * 2);

    /* 必须序列化成合法 XML：<br> 之类的空标签在 SVG 里不能单写 */
    var html = new XMLSerializer().serializeToString(page.node);

    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '">' +
      '<foreignObject x="0" y="0" width="' + W + '" height="' + H + '">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" class="doc' +
      (naturalLayout ? " natural fit" : "") + (MODE === "read" ? " doc-read" : "") + '" style="width:' + W +
      'px;height:' + H + 'px;overflow:hidden;">' +
      "<style>" + css + "\n.doc{" + lookCss() + "}</style>" +
      html +
      "</div></foreignObject></svg>";

    /* 用 data: 而不是 blob:，blob 会让 canvas 被标记为污染、toBlob 失败 */
    var url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement("canvas");
        c.width = Math.round(W * scale);
        c.height = Math.round(H * scale);
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c);
      };
      img.onerror = function () { reject(new Error("页面渲染失败")); };
      img.src = url;
    });
  }

  function saveCanvas(canvas, name) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) {
        if (!blob) return resolve(false);
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); resolve(true); }, 1200);
      }, "image/png");
    });
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 2800);
  }

  function busy(on, text) {
    var btn = document.getElementById("exportBtn");
    btn.disabled = on;
    btn.textContent = text || (on ? "导出中…" : "导出");
  }

  function exportImages() {
    var css, pages;
    busy(true, "准备中…");

    loadExportCss()
      .then(function (c) {
        css = c;
        return collectPages();
      })
      .then(function (p) {
        pages = p;
        var list = [];
        return pages.reduce(function (chain, page, i) {
          return chain.then(function () {
            busy(true, "生成 " + (i + 1) + "/" + pages.length);
            return rasterize(page, css, 2).then(function (c) { list.push(c); });
          });
        }, Promise.resolve()).then(function () { return list; });
      })
      .then(function (list) {
        busy(false);
        if (!list.length) return;

        if (TOUCH_UI) {
          var base = (MODE === "read" ? "阅读错题卡-" : "数学错题卡-");
          return Promise.all(list.map(function (c) {
            return new Promise(function (res) { c.toBlob(function (b) { res(b); }, "image/png"); });
          })).then(function (blobs) {
            blobs = blobs.filter(Boolean);
            if (!blobs.length) return;
            var urls = blobs.map(function (b) { return URL.createObjectURL(b); });
            var files = blobs.map(function (b, i) {
              return new File([b], base + (i + 1) + ".png", { type: "image/png" });
            });
            return thumbOf(blobs[0]).then(function (pv) {
              showSaveSheet({
                title: blobs.length > 1 ? "图片已生成 · " + blobs.length + " 张" : "图片已生成",
                sub: base + "1.png" + (blobs.length > 1 ? " 等 " + blobs.length + " 个文件" : "") + " · PNG",
                preview: pv,
                files: files,
                urls: urls,
                btn: "保存到「文件」",
                hint: "在新页面里长按图片 →「存储到照片」"
              });
            });
          });
        }

        var i = 0;
        (function next() {
          if (i >= list.length) {
            toast("已保存 " + list.length + " 张图片");
            return;
          }
          var n = i + 1;
          saveCanvas(list[i], "错题卡-" + n + ".png").then(function () {
            i++;
            setTimeout(next, 280);
          });
        })();
      })
      .catch(function (e) {
        busy(false);
        alert("出图失败了：" + (e && e.message ? e.message : e) + "\n刷新一下页面再试，或者改用「PDF」导出。");
      });
  }

  function exportLong() {
    var css, pages;
    busy(true, "准备中…");

    loadExportCss()
      .then(function (c) {
        css = c;
        return collectPages();
      })
      .then(function (p) {
        pages = p;
        var scale = 2;
        var LIMIT = 24000;                          /* 超过这个高度浏览器吃不消 */
        if (pages.length * A4H * scale > LIMIT) {
          scale = Math.max(0.65, LIMIT / (pages.length * A4H));
        }
        var list = [];
        return pages.reduce(function (chain, page, i) {
          return chain.then(function () {
            busy(true, "生成 " + (i + 1) + "/" + pages.length);
            return rasterize(page, css, scale).then(function (c) { list.push(c); });
          });
        }, Promise.resolve()).then(function () { return list; });
      })
      .then(function (list) {
        if (!list.length) { busy(false); return; }

        var w = list[0].width;
        var total = list.reduce(function (s, c) { return s + c.height; }, 0);
        var out = document.createElement("canvas");
        out.width = w;
        out.height = total;
        var ctx = out.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, total);

        var y = 0;
        list.forEach(function (c) {
          ctx.drawImage(c, 0, y);
          y += c.height;
        });

        busy(false);
        if (TOUCH_UI) {
          return new Promise(function (res) { out.toBlob(res, "image/png"); }).then(function (blob) {
            if (!blob) return;
            var url = URL.createObjectURL(blob);
            var file = new File([blob], "错题卡-长图.png", { type: "image/png" });
            return thumbOf(blob).then(function (pv) {
              showSaveSheet({
                title: "长图已生成",
                sub: w + " × " + total + " · PNG",
                preview: pv,
                files: [file],
                urls: [url],
                btn: "保存到「文件」",
                hint: "在新页面里长按图片 →「存储到照片」"
              });
            });
          });
        }
        return saveCanvas(out, "错题卡-长图.png").then(function () {
          toast("长图已保存：" + w + " × " + total);
        });
      })
      .catch(function (e) {
        busy(false);
        alert("出图失败了：" + (e && e.message ? e.message : e) + "\n刷新一下页面再试，或者改用「PDF」导出。");
      });
  }


  /* ---------------- 导入：截图 → 卡片 ---------------- */

  var importBtn = document.getElementById("importBtn");
  var importPanel = document.getElementById("importPanel");
  var importDrop = document.getElementById("importDrop");
  var importFile = document.getElementById("importFile");
  var importText = document.getElementById("importText");
  var importParse = document.getElementById("importParse");
  var importClose = document.getElementById("importClose");

  function openImport() {
    if (!importPanel) return;
    var lp = document.getElementById("lookPanel");
    if (lp) lp.hidden = true;
    importPanel.hidden = false;
    if (importBtn) importBtn.setAttribute("aria-expanded", "true");
  }

  function closeImport() {
    if (!importPanel) return;
    importPanel.hidden = true;
    if (importBtn) importBtn.setAttribute("aria-expanded", "false");
  }

  /* 截图四周的白边裁掉，导出时图才占得住位置 */
  function trimEdge(url) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth, h = img.naturalHeight;
          if (!w || !h || w < 60 || h < 60) return resolve(url);

          var cv = document.createElement("canvas");
          cv.width = w;
          cv.height = h;
          var g = cv.getContext("2d");
          g.drawImage(img, 0, 0);
          var d = g.getImageData(0, 0, w, h).data;

          function bg(x, y) {
            var i = (y * w + x) * 4;
            return d[i] > 243 && d[i + 1] > 243 && d[i + 2] > 243;
          }
          function rowEmpty(y) { for (var x = 0; x < w; x += 3) if (!bg(x, y)) return false; return true; }
          function colEmpty(x) { for (var y = 0; y < h; y += 3) if (!bg(x, y)) return false; return true; }

          var top = 0, bottom = h - 1, left = 0, right = w - 1, hit = false;
          for (var y = 0; y < h; y++) if (!rowEmpty(y)) { top = y; hit = true; break; }
          if (!hit) return resolve(url);
          for (var y2 = h - 1; y2 >= 0; y2--) if (!rowEmpty(y2)) { bottom = y2; break; }
          for (var x2 = 0; x2 < w; x2++) if (!colEmpty(x2)) { left = x2; break; }
          for (var x3 = w - 1; x3 >= 0; x3--) if (!colEmpty(x3)) { right = x3; break; }

          var pad = Math.round(Math.min(w, h) * 0.012) + 4;
          left = Math.max(0, left - pad);
          top = Math.max(0, top - pad);
          right = Math.min(w - 1, right + pad);
          bottom = Math.min(h - 1, bottom + pad);

          var cw = right - left + 1, ch = bottom - top + 1;
          if (cw >= w * 0.97 && ch >= h * 0.97) return resolve(url);
          if (cw < 40 || ch < 40) return resolve(url);

          var cv2 = document.createElement("canvas");
          cv2.width = cw;
          cv2.height = ch;
          var g2 = cv2.getContext("2d");
          g2.fillStyle = "#fff";
          g2.fillRect(0, 0, cw, ch);
          g2.imageSmoothingQuality = "high";
          g2.drawImage(img, left, top, cw, ch, 0, 0, cw, ch);
          resolve(cv2.toDataURL("image/jpeg", JPEG_Q));
        } catch (e) {
          resolve(url);
        }
      };
      img.onerror = function () { resolve(url); };
      img.src = url;
    });
  }

  function cardIsBlank(card) {
    if (!card) return false;
    if (card.reasons && card.reasons.length) return false;
    var tk = TEXT_KEYS_BY[MODE] || [];
    for (var i = 0; i < tk.length; i++) if ((card.text[tk[i]] || "").trim()) return false;
    var ik = IMG_KEYS_BY[MODE] || [];
    for (var j = 0; j < ik.length; j++) if ((card.images[ik[j]] || []).length) return false;
    return true;
  }

  function pushImported(cards) {
    if (!cards || !cards.length) return;
    var startAt = state.cards.length;
    if (state.cards.length === 1 && cardIsBlank(state.cards[0])) {
      state.cards = [];
      startAt = 0;
    }
    cards.forEach(function (c) { state.cards.push(c); });
    hideMbar();
    renderAll();
    save();

    var sheets = pages.querySelectorAll(".sheet");
    var target = sheets[startAt] || sheets[sheets.length - 1];
    if (target && target.scrollIntoView) target.scrollIntoView({ block: "start", behavior: "smooth" });
    toast("导入 " + cards.length + " 页，每一格都能改");
  }

  function importImages(files) {
    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return /^image\//.test(f.type);
    });
    if (!list.length) return;
    if (list.length > 12) list = list.slice(0, 12);
    if (importDrop) importDrop.classList.add("busy");

    Promise.all(list.map(function (f) {
      return readFile(f).then(trimEdge);
    })).then(function (urls) {
      var cards = [];
      urls.filter(Boolean).forEach(function (u) {
        var c = emptyCard();
        if (MODE === "read") {
          c.images.board = [u];
          c.images.blank = [u];
        } else {
          c.images.draft = [u];
          c.images.blank = [u];
        }
        cards.push(c);
      });
      if (!cards.length) throw new Error("empty");
      pushImported(cards);
      closeImport();
    }).catch(function () {
      alert("图没读出来，换一张截图再试");
    }).then(function () {
      if (importDrop) importDrop.classList.remove("busy");
    });
  }

  /* 导入码：把一段 JSON 直接灌成卡片（图可以是 data URL 或 http 链接） */
  function cardFromObject(obj) {
    var c = emptyCard();
    var t = obj.text || obj;
    Object.keys(t || {}).forEach(function (k) {
      if (typeof c.text[k] === "string" && typeof t[k] === "string" && t[k]) c.text[k] = t[k];
    });
    if (Object.prototype.toString.call(obj.reasons) === "[object Array]") {
      c.reasons = obj.reasons.filter(function (x) { return typeof x === "string"; }).slice(0, 20);
    }
    if (obj.images && typeof obj.images === "object") {
      Object.keys(c.images).forEach(function (k) {
        var v = obj.images[k];
        if (Object.prototype.toString.call(v) === "[object Array]" && v.length) {
          c.images[k] = v.filter(function (x) { return typeof x === "string"; }).slice(0, 3);
        }
      });
    }
    if (obj.solMode === "img" || obj.solMode === "text") c.solMode = obj.solMode;
    if (obj.sol2Mode === "img" || obj.sol2Mode === "text") c.sol2Mode = obj.sol2Mode;
    return c;
  }

  /* 纯文字：认选项 + 答案 */
  function cardsFromText(raw) {
    var txt = (raw || "").replace(/\r/g, "").trim();
    if (!txt) return null;

    if (txt.charAt(0) === "{" || txt.charAt(0) === "[") {
      try {
        var j = JSON.parse(txt);
        var arr = Object.prototype.toString.call(j) === "[object Array]"
          ? j : (j && Object.prototype.toString.call(j.cards) === "[object Array]" ? j.cards : [j]);
        var made = arr.filter(function (o) { return o && typeof o === "object"; }).map(cardFromObject);
        if (made.length) return made;
      } catch (e) {}
    }

    var opts = {};
    var order = [];
    txt.split("\n").forEach(function (line) {
      var m = line.match(/^\s*\(?([A-H])\)?\s*[\.\)．、:：]\s*(\S.*)$/);
      if (!m) return;
      if (opts[m[1]]) return;
      opts[m[1]] = m[2].trim().replace(/\s+/g, " ");
      order.push(m[1]);
    });

    var key = "";
    var ansVal = "";
    var am = txt.match(/(?:正确答案|答案|answer)\s*[:：]?\s*([^\n]{1,60})/i);
    if (am) {
      ansVal = am[1].trim().replace(/^[\(（\s]+|[\)）\s]+$/g, "");
      if (/^[A-H]$/i.test(ansVal)) key = ansVal.toUpperCase();
    }

    if (!order.length && !ansVal) return null;

    var c = emptyCard();

    if (MODE === "read") {
      if (!order.length) return null;
      if (key && opts[key]) {
        c.text.right = key + ". " + opts[key];
        c.text.wrongopt = order.filter(function (k) { return k !== key; })
          .map(function (k) { return k + ". " + opts[k]; }).join("\n");
      } else {
        c.text.wrongopt = order.map(function (k) { return k + ". " + opts[k]; }).join("\n");
      }
      return [c];
    }

    if (key) {
      c.text.answer = opts[key] && opts[key].length <= 28 ? opts[key] : key;
    } else if (ansVal) {
      c.text.answer = ansVal;
    } else {
      return null;
    }
    return [c];
  }


  /* PDF：用 pdf.js 一页一页渲染成图，一页就是一张卡 */
  var pdfjsLoading = null;

  function loadPDFJS() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsLoading) return pdfjsLoading;
    var v = (typeof BUILD !== "undefined" && BUILD) ? BUILD : "1";
    pdfjsLoading = new Promise(function (resolve, reject) {
      var sc = document.createElement("script");
      sc.src = "pdf.min.js?v=" + v;
      sc.onload = function () {
        if (!window.pdfjsLib) return reject(new Error("pdf.js 没起来"));
        try {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = ROOT + "/pdf.worker.min.js?v=" + v;
        } catch (e) {}
        resolve(window.pdfjsLib);
      };
      sc.onerror = function () { reject(new Error("pdf.min.js 下载失败")); };
      document.head.appendChild(sc);
    });
    return pdfjsLoading;
  }

  function importFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    var pdfs = list.filter(function (f) {
      return /pdf/i.test(f.type) || /\.pdf$/i.test(f.name || "");
    });
    var imgs = list.filter(function (f) { return /^image\//.test(f.type); });
    if (imgs.length) importImages(imgs);
    if (pdfs.length) importPDF(pdfs[0]);
  }

  var impFrom = document.getElementById("impFrom");
  var impTo = document.getElementById("impTo");

  /* 大文件不整份读进内存：用 File.slice 按 pdf.js 要的范围一段段给 */
  function openPDFDoc(lib, file) {
    var CHUNK = 1024 * 1024;
    if (lib.PDFDataRangeTransport && file.size > CHUNK * 3) {
      return new Promise(function (resolve, reject) {
        file.slice(0, CHUNK).arrayBuffer().then(function (buf) {
          var transport = new lib.PDFDataRangeTransport(file.size, new Uint8Array(buf), false);
          transport.requestDataRange = function (begin, end) {
            file.slice(begin, end).arrayBuffer().then(function (b) {
              transport.onDataRange(begin, new Uint8Array(b));
            }).catch(function (e) { transport.onDataError(e); });
          };
          lib.getDocument({
            range: transport,
            disableAutoFetch: true,
            disableStream: true
          }).promise.then(resolve).catch(function () {
            if (file.size > 160 * 1024 * 1024) {
              reject(new Error("这份 PDF 结构特殊，浏览器没法只读需要的那几页"));
              return;
            }
            readAll(lib, file).then(resolve).catch(reject);
          });
        }).catch(reject);
      });
    }
    return readAll(lib, file);
  }

  function readAll(lib, file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(new Uint8Array(fr.result)); };
      fr.onerror = function () { rej(new Error("文件读不出来")); };
      fr.readAsArrayBuffer(file);
    }).then(function (buf) {
      return lib.getDocument({ data: buf }).promise;
    });
  }

  /* 把一页的文字按行拼回来（PDF 里文字是散的点，得自己排版） */
  /* 返回 { text, lines:[{y,str}] }；y 是 PDF 坐标（从页面底部量） */
  function pageText(page) {
    return page.getTextContent({ normalizeWhitespace: true }).then(function (tc) {
      var items = (tc.items || []).filter(function (i) {
        return i && typeof i.str === "string" && i.str.trim();
      });
      if (!items.length) return { text: "", lines: [] };
      var rows = {};
      items.forEach(function (it) {
        var y = Math.round(it.transform[5] / 4) * 4;
        (rows[y] = rows[y] || []).push(it);
      });
      var ys = Object.keys(rows).map(Number).sort(function (a, b) { return b - a; });
      var raw = ys.map(function (y) {
        return {
          y: y,
          str: rows[y]
            .sort(function (a, b) { return a.transform[4] - b.transform[4]; })
            .map(function (i) { return i.str; })
            .join(" ")
            .replace(/\s+/g, " ")
            .trim()
        };
      }).filter(function (o) { return o.str; });

      var merged = [];
      raw.forEach(function (o) {
        var prev = merged.length ? merged[merged.length - 1] : null;
        if (prev && /[a-z,;]$/.test(prev.str) && /^[a-z(]/.test(o.str)) {
          prev.str = prev.str + " " + o.str;
        } else {
          merged.push({ y: o.y, str: o.str });
        }
      });

      return {
        text: merged.map(function (o) { return o.str; }).join("\n"),
        lines: merged
      };
    }).catch(function () { return { text: "", lines: [] }; });
  }

  /* PDF 一行一行吐字，句子常被折断；把小写接小写的两行缝回去 */
  function joinParagraph(lines) {
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var cur = lines[i];
      var prev = out.length ? out[out.length - 1] : "";
      if (prev && /[a-z,;]$/.test(prev) && /^[a-z(]/.test(cur)) {
        out[out.length - 1] = prev + " " + cur;
      } else {
        out.push(cur);
      }
    }
    return out;
  }

  /* 只保留上面 keep 比例的部分（keep=1 就是整张） */
  function cropTop(url, keep) {
    if (!keep || keep >= 0.995) return Promise.resolve(url);
    return new Promise(function (res) {
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth;
          var h = Math.max(20, Math.round(img.naturalHeight * keep));
          var c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          var g = c.getContext("2d");
          g.fillStyle = "#fff";
          g.fillRect(0, 0, w, h);
          g.imageSmoothingQuality = "high";
          g.drawImage(img, 0, 0, w, h, 0, 0, w, h);
          res(c.toDataURL("image/jpeg", 0.92));
        } catch (e) { res(url); }
      };
      img.onerror = function () { res(url); };
      img.src = url;
    });
  }

  /* 答案 / 解析 从这一行往上就切掉，图里只留题目和选项 */
  function answerLineY(lines) {
    for (var i = 0; i < lines.length; i++) {
      if (/^(?:正确答案|答案|answer)\s*[:：]/i.test(lines[i].str)) return lines[i].y;
    }
    return null;
  }

  /* 从一页文字里认出选项、答案、解析 */
  function fieldsFromText(txt) {
    var out = { opts: {}, order: [], key: "", expl: "" };
    if (!txt) return out;

    txt.split("\n").forEach(function (line) {
      var m = line.match(/^\s*\(?([A-D])\)?\s*[\.\)．、:：]\s*(\S.{0,100})$/);
      if (m && !out.opts[m[1]]) {
        out.opts[m[1]] = m[2].trim();
        out.order.push(m[1]);
      }
    });

    var am = txt.match(/(?:正确答案|答案|answer)\s*[:：]?\s*\(?([A-D])\)?(?:\s|$)/i);
    if (am) out.key = am[1].toUpperCase();

    var ex = txt.match(/(?:解析|详解|explanation|solution)\s*[:：]?\s*([\s\S]{10,1400})/i);
    if (ex) {
      var body = ex[1];
      var cut = body.search(/(?:正确答案|答案|answer)\s*[:：]/i);
      if (cut > 0) body = body.slice(0, cut);
      out.expl = body.replace(/\n{2,}/g, "\n").trim();
    }
    return out;
  }

  function cardFromPage(url, blankUrl, f) {
    var c = emptyCard();
    var b = blankUrl || url;
    if (MODE === "read") {
      c.images.board = [url];
      c.images.blank = [b];
      if (f.key && f.opts[f.key]) {
        c.text.right = f.key + ". " + f.opts[f.key];
        c.text.wrongopt = f.order.filter(function (k) { return k !== f.key; })
          .map(function (k) { return k + ". " + f.opts[k]; }).join("\n");
      } else if (f.order.length) {
        c.text.wrongopt = f.order.map(function (k) { return k + ". " + f.opts[k]; }).join("\n");
      }
    } else {
      c.images.draft = [url];
      c.images.blank = [b];
      if (f.key) {
        c.text.answer = (f.opts[f.key] && f.opts[f.key].length <= 28) ? f.opts[f.key] : f.key;
      }
    }
    return c;
  }

  function importPDF(file) {
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) {
      var mb = Math.round(file.size / 1048576);
      var go = confirm("这份 PDF 有 " + mb + "MB，浏览器一边读一边转图会慢，扫描件更慢。\n只导页范围里的那几页，继续？");
      if (!go) return;
    }
    if (importDrop) importDrop.classList.add("busy");
    var made = [];
    var doc = null;

    loadPDFJS().then(function (lib) {
      return openPDFDoc(lib, file);
    }).then(function (d) {
      doc = d;
      var total = d.numPages;
      var from = Math.max(1, parseInt(impFrom && impFrom.value, 10) || 1);
      var to = parseInt(impTo && impTo.value, 10) || 8;
      if (to < from) to = from;
      if (from > total) from = total;
      if (to > total) to = total;
      if (to - from + 1 > 20) to = from + 19;

      var count = to - from + 1;
      var seq = Promise.resolve();
      for (var p = from; p <= to; p++) {
        (function (idx, step) {
          seq = seq.then(function () {
            toast("正在读第 " + step + " / " + count + " 页（共 " + total + " 页）");
            return doc.getPage(idx).then(function (page) {
              var base = page.getViewport({ scale: 2 });
              var k = Math.min(1, 1700 / Math.max(base.width, base.height));
              var vp = page.getViewport({ scale: 2 * k });
              var cv = document.createElement("canvas");
              cv.width = Math.round(vp.width);
              cv.height = Math.round(vp.height);
              var g = cv.getContext("2d");
              g.fillStyle = "#fff";
              g.fillRect(0, 0, cv.width, cv.height);

              var txtP = pageText(page);
              var pageH = (page.view && page.view[3] - page.view[1]) || 0;

              return page.render({ canvasContext: g, viewport: vp, background: "#fff" }).promise.then(function () {
                return txtP.then(function (t) {
                  var f = fieldsFromText(t.text);

                  /* 原题 = 整页；空题 = 把答案和解析那块涂白，重做时看不见答案 */
                  var full = cv.toDataURL("image/jpeg", 0.9);
                  var blank = full;

                  var ay = answerLineY(t.lines);
                  if (ay != null && pageH) {
                    var yImg = Math.round((1 - ay / pageH) * cv.height) - Math.round(cv.height * 0.02);
                    yImg = Math.max(0, Math.min(cv.height - 8, yImg));
                    if (yImg > cv.height * 0.18) {
                      g.fillStyle = "#fff";
                      g.fillRect(0, yImg, cv.width, cv.height - yImg);
                      blank = cv.toDataURL("image/jpeg", 0.9);
                    }
                  }

                  cv.width = 0;
                  cv.height = 0;

                  return Promise.all([trimEdge(full), trimEdge(blank)]).then(function (pair) {
                    made.push({ url: pair[0], blankUrl: pair[1], f: f });
                  });
                });
              });
            });
          });
        })(p, p - from + 1);
      }
      return seq.then(function () { return { total: total, from: from, to: to }; });
    }).then(function (info) {
      if (!made.length) throw new Error("一页都没渲染出来");
      var cards = made.map(function (it) { return cardFromPage(it.url, it.blankUrl, it.f); });
      pushImported(cards);
      closeImport();

      var nAns = 0, nOpt = 0, nExpl = 0;
      made.forEach(function (o) {
        if (o.f.key) nAns++;
        if (o.f.order.length >= 2) nOpt++;
        if (o.f.expl) nExpl++;
      });
      var tips = [];
      if (nAns) tips.push("答案 " + nAns + " 个");
      if (MODE === "read" && nOpt) tips.push("选项 " + nOpt + " 组");
      if (nExpl) tips.push("解析 " + nExpl + " 段（留在原 PDF，没抄进卡）");
      var msg = "导入 " + cards.length + " 页" + (tips.length ? "，已填 " + tips.join(" / ") : "（没提取到文字，只出了图）");
      if (info.total > info.to) msg += "；全份共 " + info.total + " 页";
      toast(msg, 4200);
    }).catch(function (e) {
      alert("这个 PDF 没读出来：" + (e && e.message ? e.message : e) + "\n可以改小页码范围再试，或者先用截图导。");
    }).then(function () {
      if (doc && doc.destroy) { try { doc.destroy(); } catch (e) {} }
      if (importDrop) importDrop.classList.remove("busy");
    });
  }

  if (importBtn) {
    importBtn.addEventListener("click", function () {
      if (importPanel.hidden) openImport();
      else closeImport();
    });
  }
  if (importClose) importClose.addEventListener("click", closeImport);
  if (importDrop) {
    importDrop.addEventListener("click", function () { importFile.click(); });
    importDrop.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        importFile.click();
      }
    });
    importDrop.addEventListener("dragover", function (e) {
      e.preventDefault();
      importDrop.classList.add("is-over");
    });
    importDrop.addEventListener("dragleave", function () {
      importDrop.classList.remove("is-over");
    });
    importDrop.addEventListener("drop", function (e) {
      e.preventDefault();
      importDrop.classList.remove("is-over");
      importFiles(e.dataTransfer.files);
    });
  }
  if (importFile) {
    importFile.addEventListener("change", function () {
      importFiles(importFile.files);
      importFile.value = "";
    });
  }
  if (importParse) {
    importParse.addEventListener("click", function () {
      var made = cardsFromText(importText.value);
      if (!made) {
        toast("没认出选项或答案，再粘一次？");
        return;
      }
      importText.value = "";
      pushImported(made);
      closeImport();
    });
  }

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && importPanel && !importPanel.hidden) closeImport();
  });

  /* ---------------- 反馈 ---------------- */

  var FB_STORE = "cuoti:fb:v1";
  var FB_REPO = "phil0215/cuoti";
  var fbPanel = document.getElementById("fbPanel");
  var fbMask = document.getElementById("fbMask");
  var fbText = document.getElementById("fbText");
  var fbKind = "bug";
  var KIND_LABEL = { bug: "哪里不对", idea: "想要的功能", other: "其他" };

  function fbOpen() {
    if (!fbPanel) return;
    try {
      var last = localStorage.getItem(FB_STORE + ":draft");
      if (last && fbText && !fbText.value) fbText.value = last;
    } catch (e) {}
    fbPanel.hidden = false;
    if (fbMask) fbMask.hidden = false;
    setTimeout(function () { if (fbText) fbText.focus(); }, 80);
  }

  function fbClose() {
    if (fbPanel) fbPanel.hidden = true;
    if (fbMask) fbMask.hidden = true;
  }

  function fbPayload() {
    var body = (fbText ? fbText.value : "").trim();
    if (!body) return null;
    return {
      kind: fbKind,
      text: body,
      time: new Date().toISOString().slice(0, 16).replace("T", " "),
      mode: MODE === "read" ? "阅读" : "数学",
      page: location.pathname,
      ua: navigator.userAgent
    };
  }

  function fbStore(p) {
    try {
      var list = JSON.parse(localStorage.getItem(FB_STORE) || "[]");
      if (!Array.isArray(list)) list = [];
      list.unshift(p);
      localStorage.setItem(FB_STORE, JSON.stringify(list.slice(0, 20)));
      localStorage.removeItem(FB_STORE + ":draft");
    } catch (e) {}
  }

  if (document.getElementById("fbBtn")) {
    document.getElementById("fbBtn").addEventListener("click", fbOpen);
  }
  if (document.getElementById("fbClose")) {
    document.getElementById("fbClose").addEventListener("click", fbClose);
  }
  if (fbMask) fbMask.addEventListener("click", fbClose);
  if (fbPanel) {
    fbPanel.addEventListener("click", function (e) {
      var k = e.target.closest ? e.target.closest("[data-kind]") : null;
      if (!k) return;
      fbKind = k.getAttribute("data-kind");
      Array.prototype.forEach.call(fbPanel.querySelectorAll("[data-kind]"), function (b) {
        b.classList.toggle("on", b === k);
      });
    });
  }

  if (fbText) {
    fbText.addEventListener("input", function () {
      try { localStorage.setItem(FB_STORE + ":draft", fbText.value); } catch (e) {}
    });
  }

  if (document.getElementById("fbSend")) {
    document.getElementById("fbSend").addEventListener("click", function () {
      var p = fbPayload();
      if (!p) { alert("先写两句吧，空白我这边收不到。"); return; }
      fbStore(p);
      var title = "[反馈] " + KIND_LABEL[p.kind] + " · " + p.text.slice(0, 24).replace(/\s+/g, " ");
      var body = p.text + "\n\n---\n时间：" + p.time + "\n模式：" + p.mode +
        "\n页面：" + p.page + "\n浏览器：" + p.ua;
      var url = "https://github.com/" + FB_REPO + "/issues/new?title=" +
        encodeURIComponent(title) + "&body=" + encodeURIComponent(body) +
        "&labels=" + encodeURIComponent("反馈");
      var w = window.open(url, "_blank");
      if (!w) location.href = url;
      if (fbText) fbText.value = "";
      try { localStorage.removeItem(FB_STORE + ":draft"); } catch (e) {}
      fbClose();
    });
  }

  if (document.getElementById("fbCopy")) {
    document.getElementById("fbCopy").addEventListener("click", function () {
      var p = fbPayload();
      if (!p) { alert("先写两句吧。"); return; }
      var txt = "【" + KIND_LABEL[p.kind] + "】" + p.text + "\n（" + p.time + " · " + p.mode + "模式）";
      var done = function () {
        var btn = document.getElementById("fbCopy");
        var o = btn.textContent;
        btn.textContent = "已复制";
        setTimeout(function () { btn.textContent = o; }, 1200);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done, function () { alert(txt); });
      } else {
        try {
          fbText.select();
          document.execCommand("copy");
          done();
        } catch (e) { alert(txt); }
      }
    });
  }

  /* ---------------- 登录 / 注册 ---------------- */

  var gateEl = document.getElementById("gate");
  var gForm = document.getElementById("gateForm");
  var gName = document.getElementById("gName");
  var gEmail = document.getElementById("gEmail");
  var gPass = document.getElementById("gPass");
  var gGo = document.getElementById("gGo");
  var gMsg = document.getElementById("gMsg");
  var gTok = document.getElementById("gTok");
  var SESSION_KEY = "cuoti:session:v1";
  var gateMode = "in";
  var gateBusy = false;

  function sessionGet() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; }
  }
  function sessionSet(name) {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify({ name: name, at: Date.now() })); } catch (e) {}
  }
  function sessionClear() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  function showGate(on) {
    if (on) document.body.classList.add("gated");
    else document.body.classList.remove("gated");
    if (gateEl) gateEl.hidden = !on;
    if (on && gMsg) { gMsg.textContent = ""; gMsg.classList.remove("ok"); }
  }

  function setMsg(t, ok) {
    if (!gMsg) return;
    gMsg.textContent = t || "";
    gMsg.classList.toggle("ok", !!ok);
  }

  function authPath(name) { return "accounts/" + encodeURIComponent(name) + "/auth.json"; }

  /* 读：有 token 走 API（实时）；没 token 先走 jsDelivr（国内能开、不限流），
     拿不到再退回 API 匿名（可能撞 60 次/小时的限流） */
  function readAnyJson(path) {
    var viaApi = function () {
      return ghGetFile(path).then(function (f) {
        if (!f) return null;
        return JSON.parse(b64utf8(f.content.replace(/\s/g, "")));
      }).catch(function () { return null; });
    };
    if (getTok()) return viaApi();
    var cdn = "https://cdn.jsdelivr.net/gh/" + SYNC_REPO + "@main/" + path;
    return fetch(cdn, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("cdn");
        return r.json();
      })
      .catch(viaApi);
  }

  function readRemoteAcc(name) {
    return readAnyJson(authPath(name));
  }

  function addLocalAcc(rec) {
    if (findAcc(rec.name)) return Promise.resolve(findAcc(rec.name));
    accounts.push(rec);
    return kvSet(ACCOUNTS_DB, accounts).then(function () { return rec; });
  }

  /* 进到应用里：选账户、读数据、按地址渲染 */
  function enterApp(name) {
    CUR_ACC = name;
    try { localStorage.setItem(ACC_KEY, name); } catch (e) {}
    sessionSet(name);
    updateAccUI();
    return loadLib().then(function () {
      load();
      renderPoints();
      renderAll();
      renderLib();
      showGate(false);
      applyRoute(routeNow());
      maybeMigrate();
    });
  }

  /* 没登录时代的旧数据，登进来后问一句要不要搬过来 */
  function maybeMigrate() {
    if (!CUR_ACC || CUR_ACC === "本机") return;
    if (lib.items && lib.items.length) return;
    kvGet("lib:本机").then(function (old) {
      if (!old || !old.items || !old.items.length) return;
      if (!confirm("这台设备上还有一份没登录时写的错题（" + old.items.length + " 道）。\n\n搬到「" + CUR_ACC + "」里吗？")) return;
      lib = old;
      saveLib();
      renderLib();
      applyRoute(routeNow());
    }).catch(function () {});
  }

  async function afterLogin(rec) {
    var days = Math.floor((Date.now() - (rec.lastLogin || rec.created || Date.now())) / 86400000);
    rec.lastLogin = Date.now();
    if (rec.email === undefined) rec.email = "";

    var local = findAcc(rec.name);
    if (local) {
      local.lastLogin = rec.lastLogin;
      if (rec.email) local.email = rec.email;
      await kvSet(ACCOUNTS_DB, accounts);
    } else {
      await addLocalAcc(rec);
    }

    /* 有 token 就顺手把登录时间写回仓库，失败不管 */
    if (getTok()) {
      ghPutFile(authPath(rec.name), JSON.stringify(rec), "login: " + rec.name).catch(function () {});
    }

    await enterApp(rec.name);

    if (days > 40) setTimeout(function () { askPurge(rec, days); }, 600);
    else if (days > 30) setTimeout(function () {
      toast("这个账户已经 " + days + " 天没登录了，" + (40 - days) + " 天内再不用就会被注销", 6000);
    }, 700);
  }

  function askPurge(rec, days) {
    if (!confirm("「" + rec.name + "」已经 " + days + " 天没登录了，按规则要注销。\n\n" +
      "点确定就清空这个账户在这台设备上的错题（可以先导出 PDF 备份）。")) return;
    lib = { items: [] };
    kvSet(libKey(), lib).then(function () {
      toast("已注销，重新注册就能继续用", 4000);
      sessionClear();
      CUR_ACC = null;
      renderLib();
      showGate(true);
    });
  }

  async function doLogin(name, pass) {
    var rec = findAcc(name) || await readRemoteAcc(name);
    if (!rec) throw new Error("这台设备和仓库里都没有叫「" + name + "」的账户。");
    if (!rec.hash) throw new Error("这个账户没设密码，换个名字。");
    var h = await hashPass(pass, rec.salt);
    if (h !== rec.hash) throw new Error("密码不对。");
    await afterLogin(rec);
  }

  async function doRegister(name, email, pass) {
    if (!/^[^\s@]{1,16}$/.test(name)) throw new Error("用户名 1–16 个字，别带空格和 @。");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("邮箱格式看着不对。");
    if (pass.length < 6) throw new Error("密码至少 6 位。");
    if (findAcc(name)) throw new Error("这台设备上已经有「" + name + "」了，直接登录。");

    var exist = await readRemoteAcc(name);
    if (exist) throw new Error("「" + name + "」已经被注册过了，换一个。");
    if (!getTok()) throw new Error("注册要往仓库里写一个文件，先点下面那行把 token 填上。");

    var salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    var hash = await hashPass(pass, salt);
    var rec = { name: name, email: email, salt: salt, hash: hash, created: Date.now(), lastLogin: Date.now() };

    try {
      await ghPutFile(authPath(name), JSON.stringify(rec), "signup: " + name);
    } catch (e) {
      throw new Error("写不进仓库：" + (e && e.message ? e.message : e) + "。token 要有 Contents 读写权限。");
    }
    await addLocalAcc(rec);
    await afterLogin(rec);
  }

  function gateSubmit() {
    if (gateBusy) return;
    var name = (gName.value || "").trim();
    var email = (gEmail.value || "").trim();
    var pass = gPass.value || "";
    if (!name) { setMsg("用户名还没填。"); gName.focus(); return; }
    if (!pass) { setMsg("密码还没填。"); gPass.focus(); return; }

    gateBusy = true;
    gGo.disabled = true;
    setMsg(gateMode === "up" ? "正在建账户…" : "正在登录…", true);

    var task;
    try {
      task = gateMode === "up" ? doRegister(name, email, pass) : doLogin(name, pass);
    } catch (e) {
      gateBusy = false; gGo.disabled = false;
      setMsg(e.message || String(e));
      return;
    }

    Promise.resolve(task).then(function () {
      gateBusy = false;
      gGo.disabled = false;
      if (gPass) gPass.value = "";
      setMsg("");
    }).catch(function (e) {
      gateBusy = false;
      gGo.disabled = false;
      setMsg(e && e.message ? e.message : String(e));
    });
  }

  if (gForm) {
    gForm.addEventListener("submit", function (e) {
      e.preventDefault();
      gateSubmit();
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll(".gate-tab"), function (b) {
    b.addEventListener("click", function () {
      gateMode = b.getAttribute("data-gate");
      Array.prototype.forEach.call(document.querySelectorAll(".gate-tab"), function (x) {
        x.classList.toggle("on", x === b);
      });
      if (gForm) gForm.classList.toggle("g-upmode", gateMode === "up");
      if (gGo) gGo.textContent = gateMode === "up" ? "注册" : "登录";
      if (gPass) gPass.autocomplete = gateMode === "up" ? "new-password" : "current-password";
      setMsg("");
    });
  });

  /* 这台设备一旦有 token，输入框就永久藏起来，之后登录自动带上 */
  function applyTokVis() {
    var has = !!getTok();
    var gFoot = document.querySelector(".g-foot");
    if (gFoot) gFoot.hidden = has;
    var syncTokEl = document.getElementById("syncTok");
    if (syncTokEl) syncTokEl.hidden = has;
  }
  applyTokVis();

  var gTokBtn = document.getElementById("gTokBtn");
  if (gTokBtn && gTok) {
    gTok.value = getTok();
    gTokBtn.addEventListener("click", function () { gTok.hidden = !gTok.hidden; if (!gTok.hidden) gTok.focus(); });
    gTok.addEventListener("change", function () {
      setTok(gTok.value.trim());
      setMsg(gTok.value.trim() ? "token 记住了，只存在这台设备。" : "token 清掉了。", true);
      applyTokVis();
    });
  }

  /* 退出登录：设置面板里那个按钮 */
  function logout() {
    if (!confirm("退出「" + (CUR_ACC || "") + "」？本机数据都留着，下次登录还在。")) return;
    persist();
    sessionClear();
    CUR_ACC = null;
    try { localStorage.removeItem(ACC_KEY); } catch (e) {}
    showGate(true);
    if (gName) gName.value = "";
    if (gPass) gPass.value = "";
  }

  /* ---------------- 错因库：统计 / 导出 ---------------- */

  var czBtn = document.getElementById("czBtn");
  var czPanel = document.getElementById("czPanel");
  var czMask = document.getElementById("czMask");
  var czBody = document.getElementById("czBody");
  var czSum = document.getElementById("czSum");
  var czCount = document.getElementById("czCount");
  var czEditBtn = document.getElementById("czEdit");
  var czEditing = false;

  /* 老版本存的六个死因，能对上号的就并进新库 */
  var OLD_CAUSE = {
    "没思路": "算题·没思路",
    "知识点不清": "算题·知识点记错/不熟",
    "时间不够": "其他·时间不够",
    "读题/漏信息": "读题·读题时漏信息"
  };

  /* 卡片上这几个快捷项，能对上库里的就存库里的值，对不上的原样存 */
  var QUICK_MAP = {
    "读题/漏信息": "读题·读题时漏信息",
    "没思路": "算题·没思路",
    "知识点不清": "算题·知识点记错/不熟",
    "时间不够": "其他·时间不够"
  };

  /* 错因库是可以自己改的：改过的存在 lib.causes 里，跟着账户走、云同步也带上 */
  function causeGroups() {
    if (lib && lib.causes && lib.causes.length) return lib.causes;
    return FORM.causeGroups;
  }

  function ensureCauses() {
    if (!lib.causes) {
      lib.causes = causeGroups().map(function (g) { return { g: g.g, items: g.items.slice() }; });
    }
    return lib.causes;
  }

  function saveCauses() {
    lib.causes = causeGroups().map(function (g) {
      return { g: g.g, items: g.items.slice() };
    });
    saveLib();
    renderAll();
    updateCzCount();
  }

  function causeOf(v) {
    if (!v) return "";
    if (v.indexOf("·") > 0) return v;
    return OLD_CAUSE[v] || "";
  }

  function mathEntries() {
    return lib.items.filter(function (e) {
      return e.mode !== "read" && e.data && e.data.cards;
    });
  }

  function collectCauses() {
    var counts = {}, total = 0, marked = 0, marks = 0, old = 0;
    var valid = {};
    (FORM.quickCauses || []).forEach(function (v) { valid[v] = 1; });
    causeGroups().forEach(function (g) {
      g.items.forEach(function (it) { valid[g.g + "·" + it] = 1; });
    });
    mathEntries().forEach(function (e) {
      (e.data.cards || []).forEach(function (c) {
        total++;
        var rs = c.reasons || [];
        if (!rs.length) return;
        marked++;
        rs.forEach(function (v) {
          var k = causeOf(v);
          if (k && valid[k]) { counts[k] = (counts[k] || 0) + 1; marks++; }
          else { old++; marks++; }
        });
      });
    });
    return { counts: counts, total: total, marked: marked, marks: marks, old: old, n: mathEntries().length };
  }

  function updateCzCount() {
    if (!czCount) return;
    var d = collectCauses();
    czCount.textContent = d.marks ? d.marks + " 处" : "还没记";
  }

  function editHtml() {
    var h = "";
    causeGroups().forEach(function (g) {
      h += '<div class="cz-group"><div class="cz-gh"><b>' + esc(g.g) + '</b>' +
        '<button class="cz-delg" type="button" data-czgdel="' + esc(g.g) + '">删掉整组</button></div>' +
        '<div class="cz-eds">';
      g.items.forEach(function (it) {
        h += '<span class="cz-e">' + esc(it) +
          '<button type="button" data-czdel="' + esc(g.g + "\u00b7" + it) + '" aria-label="删除这一项">×</button></span>';
      });
      h += '<button class="cz-add" type="button" data-czadd="' + esc(g.g) + '">＋ 加一项</button></div></div>';
    });
    h += '<button class="cz-addgroup" id="czAddGroup" type="button">＋ 新增大类</button>';
    h += '<div class="cz-tip">改完自动存，跟账户一起走；老的错题里记过的项不会因为删掉而消失，统计里会算成「已删掉的项」。</div>';
    return h;
  }

  function renderCauseStats() {
    var d = collectCauses();
    if (!czPanel || czPanel.hidden) return;

    if (czEditing) {
      if (czSum) czSum.textContent = "点 × 删掉，点「＋」加一项";
      czBody.innerHTML = editHtml();
      return;
    }
    if (czCount) czCount.textContent = d.marks ? d.marks + " 处" : "还没记";

    if (czSum) {
      czSum.innerHTML = d.marks
        ? '<b>' + d.n + '</b> 道数学题 · <b>' + d.marked + '</b> 道标了错因 · 一共 <b>' + d.marks + '</b> 处'
        : '还没有标过错因';
    }

    if (!d.marks) {
      czBody.innerHTML = '<div class="cz-empty">打开一道数学题，在「死因」那一格里点几个错因，这里就会有统计。<br>' +
        '读题 / 转图文 / 算题 / 填答案 / 其他，跟你那份「数学错因库」一个结构。</div>';
      return;
    }

    var max = 1;
    Object.keys(d.counts).forEach(function (k) { if (d.counts[k] > max) max = d.counts[k]; });

    var html = "";
    var qs = 0;
    (FORM.quickCauses || []).forEach(function (v) { qs += (d.counts[QUICK_MAP[v] || v] || 0) + (d.counts[v] || 0); });
    if (qs) {
      html += '<div class="cz-group"><div class="cz-gh"><b>常用</b><span>' + qs + " 处</span></div>";
      (FORM.quickCauses || []).forEach(function (v) {
        var vc = (d.counts[QUICK_MAP[v] || v] || 0) + (d.counts[v] || 0);
        html += '<div class="cz-row"><span class="cz-n" title="' + esc(v) + '">' + esc(v) + '</span>' +
          '<span class="cz-track' + (vc ? " has" : "") + '">' + (vc ? '<i style="width:' + Math.round(vc / max * 100) + '%"></i>' : "") + '</span>' +
          '<span class="cz-v">' + vc + "</span></div>";
      });
      html += "</div>";
    }
    causeGroups().forEach(function (g) {
      var sum = 0;
      g.items.forEach(function (it) { sum += d.counts[g.g + "·" + it] || 0; });
      html += '<div class="cz-group"><div class="cz-gh"><b>' + esc(g.g) + '</b><span>' + sum + " 处</span></div>";
      g.items.forEach(function (it) {
        var v = d.counts[g.g + "·" + it] || 0;
        var w = Math.round((v / max) * 100);
        html += '<div class="cz-row"><span class="cz-n" title="' + esc(it) + '">' + esc(it) + '</span>' +
          '<span class="cz-track' + (v ? " has" : "") + '">' + (v ? '<i style="width:' + w + '%"></i>' : "") + '</span>' +
          '<span class="cz-v">' + v + "</span></div>";
      });
      html += "</div>";
    });
    if (d.old) {
      html += '<div class="cz-group"><div class="cz-gh"><b>旧标记</b><span>' + d.old + ' 处</span></div>' +
        '<div class="cz-row"><span class="cz-n">老版本里选过、新库里没有对应项</span>' +
        '<span class="cz-track"><i style="width:100%"></i></span><span class="cz-v">' + d.old + "</span></div></div>";
    }
    czBody.innerHTML = html;
  }

  function headTextOf(st) {
    var t = (st && st.srcType) || "";
    if (t === "train") return "专训题·Topic " + (st.topic || "-");
    if (t === "freq") return "高频题";
    if (t === "td") return "TD·单元 " + (st.unitNo || "-");
    var b = [];
    if (st && st.year) b.push(st.year + "年");
    if (st && st.month) b.push(st.month + "月");
    if (st && st.paper) b.push(st.paper);
    return b.join(" ") || "没标来源";
  }

  function csvCell(v) {
    var t = String(v == null ? "" : v);
    return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  function exportCauseCsv() {
    var rows = {};
    mathEntries().forEach(function (e) {
      var src = headTextOf(e.data);
      if (!rows[src]) rows[src] = {};
      (e.data.cards || []).forEach(function (c) {
        (c.reasons || []).forEach(function (v) {
          var qHit = null;
          (FORM.quickCauses || []).forEach(function (q) {
            if (!qHit && (v === q || v === QUICK_MAP[q])) qHit = q;
          });
          if (qHit) {
            qCount[src] = qCount[src] || {};
            qCount[src][qHit] = (qCount[src][qHit] || 0) + 1;
            return;
          }
          var k = causeOf(v);
          var key = k || "旧标记·" + v;
          rows[src][key] = (rows[src][key] || 0) + 1;
        });
      });
    });

    var flat = [];
    causeGroups().forEach(function (g) {
      g.items.forEach(function (it) { flat.push({ g: g.g, it: it, v: g.g + "·" + it }); });
    });

    var l1 = ["题目", "常用"], l2 = ["", "（卡片上的快捷项）"];
    (FORM.quickCauses || []).forEach(function (v) { l1.push("常用"); l2.push(v); });
    var qCount = {};
    flat.forEach(function (f) { l1.push(f.g); l2.push(f.it); });

    var lines = [l1.map(csvCell).join(","), l2.map(csvCell).join(",")];
    Object.keys(rows).forEach(function (src) {
      var line = [src];
      (FORM.quickCauses || []).forEach(function (v) { line.push((qCount[src] || {})[v] || 0); });
      flat.forEach(function (f) { line.push(rows[src][f.v] || 0); });
      lines.push(line.map(csvCell).join(","));
    });

    var csv = "\ufeff" + lines.join("\r\n");
    var blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "错因库 " + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  function openCz(on) {
    if (!czPanel) return;
    if (!on) { czEditing = false; if (czEditBtn) czEditBtn.textContent = "编辑"; }
    czPanel.hidden = !on;
    if (czMask) czMask.hidden = !on;
    if (on) renderCauseStats();
  }

  if (czBtn) czBtn.addEventListener("click", function () { openCz(true); });
  if (czMask) czMask.addEventListener("click", function () { openCz(false); });
  if (document.getElementById("czClose")) {
    document.getElementById("czClose").addEventListener("click", function () { openCz(false); });
  }
  if (czEditBtn) {
    czEditBtn.addEventListener("click", function () {
      czEditing = !czEditing;
      czEditBtn.textContent = czEditing ? "看统计" : "编辑";
      czEditBtn.classList.toggle("on", czEditing);
      renderCauseStats();
    });
  }

  if (czBody) {
    czBody.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("button") : null;
      if (!t) return;
      var gs = ensureCauses();

      if (t.hasAttribute("data-czdel")) {
        var val = t.getAttribute("data-czdel");
        var k = val.indexOf("\u00b7");
        var gname = val.slice(0, k), item = val.slice(k + 1);
        for (var i = 0; i < gs.length; i++) {
          if (gs[i].g !== gname) continue;
          gs[i].items = gs[i].items.filter(function (x) { return x !== item; });
        }
        saveCauses();
        renderCauseStats();
        return;
      }

      if (t.hasAttribute("data-czadd")) {
        var g2 = t.getAttribute("data-czadd");
        var name = prompt("往「" + g2 + "」里加一项，写错因：");
        name = (name || "").trim();
        if (!name) return;
        for (var j = 0; j < gs.length; j++) {
          if (gs[j].g !== g2) continue;
          if (gs[j].items.indexOf(name) >= 0) { alert("这一项已经有了。"); return; }
          gs[j].items.push(name);
        }
        saveCauses();
        renderCauseStats();
        return;
      }

      if (t.hasAttribute("data-czgdel")) {
        var g3 = t.getAttribute("data-czgdel");
        var grp = null;
        for (var m = 0; m < gs.length; m++) if (gs[m].g === g3) grp = gs[m];
        if (!grp) return;
        if (!confirm("删掉「" + g3 + "」这一组（" + grp.items.length + " 项）？")) return;
        lib.causes = gs.filter(function (x) { return x.g !== g3; });
        saveCauses();
        renderCauseStats();
        return;
      }

      if (t.id === "czAddGroup") {
        var gn = prompt("新大类的名字（比如「审题」「验算」）：");
        gn = (gn || "").trim();
        if (!gn) return;
        if (gs.some(function (x) { return x.g === gn; })) { alert("这个大类已经有了。"); return; }
        var it = prompt("「" + gn + "」下面的第一项叫什么？");
        it = (it || "").trim();
        var next = causeGroups().map(function (g) { return { g: g.g, items: g.items.slice() }; });
        next.push({ g: gn, items: it ? [it] : [] });
        lib.causes = next;
        saveCauses();
        renderCauseStats();
      }
    });
  }

  if (document.getElementById("czCsv")) {
    document.getElementById("czCsv").addEventListener("click", exportCauseCsv);
  }

  /* ---------------- 云同步：GitHub 私有目录 ---------------- */

  /* 页面仓库只放代码；用户数据一律进 cuoti-data，两边分开。
     内嵌 token 只给 cuoti-data 的 Contents 读写权限，填了以后界面就不再出现 token。 */
  var PAGE_REPO = "phil0215/cuoti";
  var SYNC_REPO = "phil0215/cuoti-data";
  var EMBED_TOKEN = "";
  var TOK_KEY = "cuoti:tok:v1";

  function utf8b64(str) {
    var bytes = new TextEncoder().encode(str), s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function b64utf8(b) {
    var bin = atob(b), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function getTok() {
    if (EMBED_TOKEN) return EMBED_TOKEN;
    try { return localStorage.getItem(TOK_KEY) || ""; } catch (e) { return ""; }
  }
  function setTok(t) { try { localStorage.setItem(TOK_KEY, t); } catch (e) {} }

  function ghHeaders() {
    var h = {
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json"
    };
    var t = getTok();
    if (t) h["Authorization"] = "token " + t;
    return h;
  }

  function ghGetFile(path) {
    return fetch("https://api.github.com/repos/" + SYNC_REPO + "/contents/" + path + "?t=" + Date.now(), {
      headers: ghHeaders(), cache: "no-store"
    }).then(function (r) {
      if (r.status === 404) return null;
      if (r.status === 401) throw new Error("token 不对或没权限");
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function ghPutFile(path, text, msg) {
    var content = utf8b64(text);
    return ghGetFile(path).catch(function () { return null; }).then(function (ex) {
      var body = { message: msg || ("sync " + path), content: content, branch: "main" };
      if (ex && ex.sha) body.sha = ex.sha;
      return fetch("https://api.github.com/repos/" + SYNC_REPO + "/contents/" + path, {
        method: "PUT", headers: ghHeaders(), body: JSON.stringify(body)
      });
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) throw new Error("token 权限不够（需要 Contents 读写）");
      if (!r.ok) return r.text().then(function (t) { throw new Error("HTTP " + r.status); });
      return r.json();
    });
  }

  /* 同步用的密钥只跟「账户名 + 密码」有关，换一台设备同名同密码也能解开 */
  function syncKey(pass, name) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(pass || ""), "PBKDF2", false, ["deriveKey"])
      .then(function (k) {
        return crypto.subtle.deriveKey(
          { name: "PBKDF2", salt: enc.encode("cuoti-sync|" + (name || "local")), iterations: 120000, hash: "SHA-256" },
          k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
        );
      });
  }

  function syncPath(name) {
    return "accounts/" + encodeURIComponent(name) + "/data.json";
  }

  function setSyncState(t) {
    var el = document.getElementById("syncState");
    if (el) el.textContent = t;
  }

  function doUpload() {
    var acc = findAcc(CUR_ACC);
    if (!acc) { alert("先选个账户。"); return; }
    var pass = "";
    if (acc.hash) {
      pass = prompt("输入「" + CUR_ACC + "」的密码（用来加密上传的文件）");
      if (pass === null) return;
    }
    setSyncState("上传中…");
    var payload = JSON.stringify(lib);
    syncKey(pass, CUR_ACC).then(function (key) {
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, new TextEncoder().encode(payload))
        .then(function (buf) {
          var doc = {
            name: CUR_ACC, v: 1, enc: !!acc.hash,
            iv: b64(iv), blob: b64(buf), at: new Date().toISOString()
          };
          return ghPutFile(syncPath(CUR_ACC), JSON.stringify(doc), "sync: " + CUR_ACC);
        });
    }).then(function () {
      setSyncState("已上传 " + new Date().toTimeString().slice(0, 5));
      toast("已上传到仓库", 1800);
    }).catch(function (e) {
      setSyncState("上传失败");
      alert("上传没成功：" + (e && e.message ? e.message : e) + "\n\n检查两件事：token 有没有 Contents 读写权限；仓库是不是这个地址。");
    });
  }

  function doDownload() {
    var acc = findAcc(CUR_ACC);
    if (!acc) { alert("先选个账户。"); return; }
    setSyncState("拉取中…");
    readAnyJson(syncPath(CUR_ACC)).then(function (doc) {
      if (!doc) throw new Error("仓库里还没有「" + CUR_ACC + "」的数据");
      var pass = "";
      if (acc.hash) {
        pass = prompt("输入「" + CUR_ACC + "」的密码");
        if (pass === null) throw new Error("cancel");
      }
      return syncKey(pass, CUR_ACC).then(function (key) {
        return crypto.subtle.decrypt(
          { name: "AES-GCM", iv: unb64(doc.iv) }, key, unb64(doc.blob)
        );
      }).then(function (buf) {
        return JSON.parse(new TextDecoder().decode(buf));
      });
    }).then(function (data) {
      if (!data || !data.items) throw new Error("文件格式不对");
      if (!confirm("用仓库里的覆盖这台设备上的？\n仓库里有 " + data.items.length + " 道，现在这台有 " + lib.items.length + " 道。")) {
        setSyncState("取消了");
        return;
      }
      lib = data;
      CURID = null;
      saveLib();
      renderLib();
      setSyncState("已拉取 " + new Date().toTimeString().slice(0, 5));
      toast("已拉取", 1600);
      goHome();
    }).catch(function (e) {
      if (e && e.message === "cancel") { setSyncState("取消了"); return; }
      setSyncState("拉取失败");
      if (e && (e.name === "OperationError" || /decrypt/i.test(String(e)))) {
        alert("密码不对，这个文件解不开。\n\n账户名和密码都得跟当初上传时一模一样。");
        return;
      }
      alert("拉取没成功：" + (e && e.message ? e.message : e));
    });
  }

  if (document.getElementById("syncUp")) {
    document.getElementById("syncUp").addEventListener("click", doUpload);
  }
  if (document.getElementById("syncDown")) {
    document.getElementById("syncDown").addEventListener("click", doDownload);
  }
  (function () {
    var t = document.getElementById("syncTok");
    if (!t) return;
    t.value = getTok();
    t.addEventListener("change", function () { setTok(t.value.trim()); toast("token 已存在这台设备", 1400); });
    if (getTok()) setSyncState("已设置");
  })();

  /* ---------------- 账户界面 ---------------- */

  var accPanel = document.getElementById("accPanel");
  var accMask = document.getElementById("accMask");
  var accList = document.getElementById("accList");
  var accNameEl = document.getElementById("accName");

  function updateAccUI() {
    if (accNameEl) accNameEl.textContent = CUR_ACC || "本机";
  }

  function renderAccList() {
    if (!accList) return;
    var h = "";
    for (var i = 0; i < accounts.length; i++) {
      var a = accounts[i];
      h += '<button class="acc-item' + (a.name === CUR_ACC ? " on" : "") + '" type="button" data-acc="' + esc(a.name) + '">' +
        '<span class="acc-nm">' + esc(a.name) + "</span>" +
        '<span class="acc-sub">' + (a.hash ? "有密码" : "没密码") +
        (a.name === CUR_ACC ? " · 正在用" : "") + "</span>" +
        (a.name === CUR_ACC ? "" : '<span class="acc-go">切换</span>') +
        "</button>";
    }
    accList.innerHTML = h;
  }

  function openAcc() {
    if (!accPanel) return;
    renderAccList();
    updateAccUI();
    accPanel.hidden = false;
    if (accMask) accMask.hidden = false;
  }
  function closeAcc() {
    if (accPanel) accPanel.hidden = true;
    if (accMask) accMask.hidden = true;
  }

  /* 真正切过去（不再校验，内部用） */
  function activate(name) {
    var prevKey = libKey();
    var frozen = lib;
    return kvSet(prevKey, frozen).then(function () {
      CUR_ACC = name;
      try { localStorage.setItem(ACC_KEY, name); } catch (e) {}
      lib = { items: [] };
      CURID = null;
      return loadLib();
    }).then(function () {
      updateAccUI();
      renderAccList();
      renderLib();
      closeAcc();
      closePanelSafe();
      goHome();
      toast("当前账户：" + name, 1600);
    });
  }

  function switchAccount(name) {
    var a = findAcc(name);
    if (!a) return Promise.resolve();
    if (!a.hash) return activate(name);
    var p = prompt("输入「" + name + "」的密码");
    if (p === null) return Promise.resolve();
    return hashPass(p, a.salt).then(function (h) {
      if (h !== a.hash) { alert("密码不对。"); return; }
      return activate(name);
    });
  }

  function closePanelSafe() {
    var lp = document.getElementById("lookPanel");
    if (lp) lp.hidden = true;
    var sb = document.getElementById("setBtn");
    if (sb) sb.setAttribute("aria-expanded", "false");
  }

  function createAccount(name, pass) {
    name = (name || "").trim().slice(0, 16);
    if (!name) { alert("先起个名字。"); return Promise.resolve(); }
    if (findAcc(name)) { alert("已经有叫「" + name + "」的账户了。"); return Promise.resolve(); }
    var salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    var rec = { name: name, salt: salt, hash: "", created: Date.now() };
    var done = function () {
      accounts.push(rec);
      return kvSet(ACCOUNTS_DB, accounts).then(function () {
        return activate(name);      /* 刚建好，直接进，不用再输一遍 */
      });
    };
    if (!pass) return done();
    return hashPass(pass, salt).then(function (h) {
      rec.hash = h;
      return done();
    });
  }

  if (document.getElementById("accBtn")) {
    document.getElementById("accBtn").addEventListener("click", openAcc);
  }
  if (document.getElementById("accClose")) {
    document.getElementById("accClose").addEventListener("click", closeAcc);
  }
  if (accMask) accMask.addEventListener("click", closeAcc);

  if (accList) {
    accList.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-acc]") : null;
      if (!b) return;
      var name = b.getAttribute("data-acc");
      if (name === CUR_ACC) return;
      switchAccount(name);
    });
  }

  if (document.getElementById("accCreate")) {
    document.getElementById("accCreate").addEventListener("click", function () {
      var n = document.getElementById("accNewName");
      var p = document.getElementById("accNewPass");
      createAccount(n ? n.value : "", p ? p.value : "").then(function () {
        if (n) n.value = "";
        if (p) p.value = "";
      });
    });
  }

  window.addEventListener("popstate", function () {
    applyRoute(routeNow());
  });

  /* 线上有新版本时只提醒，不替用户刷新（正在写的东西会没） */
  window.cuotiOfferUpdate = function (v) {
    if (document.getElementById("updBar")) return;
    var bar = document.createElement("div");
    bar.id = "updBar";
    bar.className = "upd-bar";
    bar.innerHTML = '<span>有新版本</span><button type="button" id="updGo">更新</button><button type="button" id="updX" aria-label="稍后">×</button>';
    document.body.appendChild(bar);
    bar.querySelector("#updGo").addEventListener("click", function () {
      persist();
      try { sessionStorage.setItem("cuoti:reload", "0"); } catch (e) {}
      location.href = routePath(viewName(), CURID);
    });
    bar.querySelector("#updX").addEventListener("click", function () { bar.remove(); });
  };

  if (document.getElementById("logoutBtn")) {
    document.getElementById("logoutBtn").addEventListener("click", logout);
  }

  /* ---------------- 本机容量 + 备份文件 ---------------- */

  function fmtSize(n) {
    if (typeof n !== "number" || !isFinite(n)) return "—";
    var u = ["B", "KB", "MB", "GB", "TB"], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 ? Math.round(n) : n.toFixed(n >= 10 ? 0 : 1)) + " " + u[i];
  }

  /* 让浏览器别在空间紧张时把我们的数据当临时缓存清掉 */
  function requestPersist() {
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    } catch (e) {}
  }

  function refreshStore() {
    var bar = document.getElementById("storeFill");
    var txt = document.getElementById("storeState");
    if (!txt) return;
    if (!navigator.storage || !navigator.storage.estimate) { txt.textContent = "本机"; return; }
    navigator.storage.estimate().then(function (e) {
      var used = e.usage || 0, quota = e.quota || 0;
      txt.textContent = fmtSize(used) + " / " + fmtSize(quota);
      if (bar) {
        var p = quota ? (used / quota) * 100 : 0;
        bar.style.width = Math.max(Math.min(p, 100), 0.8) + "%";
        bar.classList.toggle("warn", p > 85);
      }
      var tip = document.getElementById("storeTip");
      if (tip && quota) {
        var room = Math.max(0, quota - used);
        var n = Math.floor(room / (0.8 * 1024 * 1024));   /* 按每题三张图约 0.8M 估 */
        tip.textContent = "浏览器给多少看你磁盘剩多少。按每道题三张图算，还能放大约 " + n + " 道。";
      }
    }).catch(function () { txt.textContent = "本机"; });
  }

  function stampNow() {
    var d = new Date(), p = function (x) { return (x < 10 ? "0" : "") + x; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
  }

  function doBackup() {
    try { persist(); } catch (e) {}          /* 先把当前这张写进仓库再打包 */
    var payload = {
      app: "cuoti", kind: "backup", at: Date.now(),
      lib: { items: lib.items || [], causes: lib.causes || null }
    };
    var blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "错题本备份-" + stampNow() + ".json";
    a.style.display = "none";
    /* 点这个假链接会冒泡到 document，把设置面板一起关掉，这里挡住 */
    a.addEventListener("click", function (ev) { ev.stopPropagation(); });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); if (a.parentNode) a.remove(); }, 4000);
    toast("备份文件已下载", 1600);
    setTimeout(refreshStore, 800);
  }

  function doRestore(file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () {
      var o = null;
      try { o = JSON.parse(fr.result); } catch (e) {}
      var src = o && o.lib && o.lib.items ? o.lib : (o && o.items ? o : null);
      if (!src || !src.items || !src.items.length) {
        alert("这个文件里没有错题。\n选的是「错题本备份-日期.json」吗？");
        return;
      }
      var have = {};
      (lib.items || []).forEach(function (x) { if (x && x.id) have[x.id] = 1; });
      var add = 0;
      src.items.forEach(function (x) {
        if (!x || !x.id || have[x.id]) return;
        have[x.id] = 1;
        lib.items.unshift(x);
        add++;
      });
      var czAdd = false;
      if (src.causes && src.causes.length && (!lib.causes || !lib.causes.length)) {
        lib.causes = src.causes;
        czAdd = true;
      }
      lib.items.sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
      saveLib();
      renderLib();
      updateCzCount();
      refreshStore();
      alert("恢复完成：新增 " + add + " 道" + (czAdd ? "，错因库也一起恢复了" : "") +
        (add ? "。" : "——这个备份里的题现在都有了。"));
    };
    fr.readAsText(file);
  }

  (function () {
    var up = document.getElementById("bkUp");
    var dn = document.getElementById("bkDown");
    var fl = document.getElementById("bkFile");
    if (up) up.addEventListener("click", doBackup);
    if (dn && fl) dn.addEventListener("click", function () { fl.value = ""; fl.click(); });
    if (fl) fl.addEventListener("change", function () { if (fl.files && fl.files[0]) doRestore(fl.files[0]); });
  })();

    /* ---------------- 启动 ---------------- */

  try { if (localStorage.getItem(MODE_STORE) === "read") MODE = "read"; } catch (e) {}
  applyModeChrome();

  loadLook();
  loadSplit();
  buildLookUI();
  applyLook();

  /* 不设账户也不登录：打开就是本机那一份 */
  loadAccounts().then(function () {
    updateAccUI();
    return enterApp("本机");
  }).catch(function () {
    return enterApp("本机");
  }).then(function () {
    requestPersist();
    refreshStore();
  });
})();