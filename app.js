/* ============================================================
   错题卡 —— 8 个模块，填写 + 导出 A4 PDF
   改文案 / 死因 / 考点库请动 config.js
   ============================================================ */

(function () {
  "use strict";

  var STORE = "cuoti:card:v4";
  var MAX_SIDE = 1400;
  var JPEG_Q = 0.85;

  var TEXT_KEYS = ["point", "solution", "improve", "answer", "wrong", "reasonOther"];
  var IMG_KEYS = ["draft", "blank", "solution"];

  var state = null;
  var pendingSlot = null;
  var activeSlot = null;
  var saveTimer = null;
  var warnedQuota = false;

  var pages = document.getElementById("pages");
  var fileInput = document.getElementById("fileInput");

  /* ---------------- 工具 ---------------- */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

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
    return {
      id: uid(),
      images: { draft: [], blank: [], solution: [] },
      reasons: [],
      solMode: "text",
      text: { point: "", solution: "", improve: "", answer: "", wrong: "", reasonOther: "" }
    };
  }

  function defaultState() {
    return { grade: FORM.grade || "", unit: FORM.unit || "", cards: [emptyCard()] };
  }

  /* ---------------- 存档 ---------------- */

  function load() {
    try {
      var raw = localStorage.getItem(STORE);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && d.cards && d.cards.length) {
          state = d;
          state.cards.forEach(function (c) {
            c.images = c.images || {};
            IMG_KEYS.forEach(function (k) {
              c.images[k] = Array.isArray(c.images[k]) ? c.images[k] : [];
            });
            c.text = c.text || {};
            TEXT_KEYS.forEach(function (k) {
              if (typeof c.text[k] !== "string") c.text[k] = "";
            });
            c.reasons = Array.isArray(c.reasons) ? c.reasons : [];
            if (c.solMode !== "image") c.solMode = "text";
          });
          return;
        }
      }
    } catch (e) { /* 存档坏了就用新的 */ }
    state = defaultState();
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(STORE, JSON.stringify(state));
        warnedQuota = false;
      } catch (e) {
        if (!warnedQuota) {
          warnedQuota = true;
          alert("浏览器本地空间满了，这次的改动可能没存住。\n建议先导出 PDF。");
        }
      }
    }, 400);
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
      del.textContent = "×";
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
      add.textContent = "＋";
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

  function taHTML(card, key, hint) {
    return '<textarea class="ta" data-text="' + card.id + ":" + key +
      '" placeholder="' + esc(hint) + '">' + esc(card.text[key]) + "</textarea>";
  }

  function sheetHTML(card, i) {
    var L = FORM.labels;
    var H = FORM.hints;
    var cid = card.id;

    var head = (i === 0)
      ? '<label class="doc-f"><span class="doc-k">Grade:</span><input data-doc="grade" value="' + esc(state.grade) + '"></label>' +
        '<label class="doc-f"><span class="doc-k">Unit:</span><input data-doc="unit" value="' + esc(state.unit) + '"></label>'
      : '<span class="doc-f"><span class="doc-k">Grade:</span><span class="doc-v" data-sync="grade">' + esc(state.grade) + "</span></span>" +
        '<span class="doc-f"><span class="doc-k">Unit:</span><span class="doc-v" data-sync="unit">' + esc(state.unit) + "</span></span>";

    var draft = '<div class="c c-draft">' +
      '<div class="c-h"><span class="t-orange">' + esc(L.draft[0]) + '</span> <i class="t-note">' + esc(L.draft[1]) + "</i></div>" +
      '<div class="c-b">' + slotHTML(card, "draft", H.draft) + "</div></div>";

    var wrong = '<div class="c c-wrong">' +
      '<div class="c-h"><span class="t-purple">' + esc(L.wrong) + "</span></div>" +
      '<div class="c-b">' + taHTML(card, "wrong", H.wrong) + "</div></div>";

    var blank = '<div class="c c-blank">' +
      '<div class="c-h"><span class="t-orange">' + esc(L.blank[0]) + '</span> <i class="t-note">' + esc(L.blank[1]) + "</i></div>" +
      '<div class="c-b">' + slotHTML(card, "blank", H.blank) + "</div></div>";

    var point = '<div class="c c-point">' +
      '<div class="c-h"><span class="t-blue">' + esc(L.point) + "</span></div>" +
      '<div class="c-b"><input class="input-line" list="pointList" data-text="' + cid + ':point"' +
      ' placeholder="' + esc(H.point) + '" value="' + esc(card.text.point) + '"></div></div>';

    var checks = FORM.reasons.map(function (r) {
      var on = card.reasons.indexOf(r) >= 0;
      return '<label class="chk"><input type="checkbox" data-reason="' + cid + '" value="' + esc(r) + '"' +
        (on ? " checked" : "") + "><span>" + esc(r) + "</span></label>";
    }).join("");

    var reason = '<div class="c c-reason">' +
      '<div class="c-h"><span class="t-red">' + esc(L.reason) + "</span></div>" +
      '<div class="c-b"><div class="checks">' + checks + "</div>" +
      '<input class="input-line" data-text="' + cid + ':reasonOther" placeholder="' + esc(H.reasonOther) + '" value="' +
      esc(card.text.reasonOther) + '"></div></div>';

    var modeText = card.solMode !== "image";
    var sol = '<div class="c c-sol mode-' + (modeText ? "text" : "image") + '" data-sol="' + cid + '">' +
      '<div class="c-h"><span class="t-green">' + esc(L.solution) + "</span>" +
      '<span class="seg">' +
      '<button type="button" data-solmode="text"' + (modeText ? ' class="on"' : "") + ">" + esc(FORM.solutionModes.text) + "</button>" +
      '<button type="button" data-solmode="image"' + (modeText ? "" : ' class="on"') + ">" + esc(FORM.solutionModes.image) + "</button>" +
      "</span></div>" +
      '<div class="c-b">' +
      '<div class="pane pane-text">' + taHTML(card, "solution", H.solution) + "</div>" +
      '<div class="pane pane-image">' + slotHTML(card, "solution", H.blank) + "</div>" +
      "</div></div>";

    var improve = '<div class="c c-improve">' +
      '<div class="c-h"><span class="t-green">' + esc(L.improve) + "</span></div>" +
      '<div class="c-b">' + taHTML(card, "improve", H.improve) + "</div></div>";

    var answer = '<div class="c c-answer">' +
      '<div class="c-h">' + esc(L.answer) + "</div>" +
      '<input class="input-line" data-text="' + cid + ':answer" placeholder="' + esc(H.answer) + '" value="' +
      esc(card.text.answer) + '"></div>';

    var delBtn = state.cards.length > 1
      ? '<button class="del" data-del="' + cid + '" type="button" title="删除这张">×</button>'
      : "";

    return '<section class="sheet" data-card="' + cid + '">' + delBtn +
      '<div class="doc-head">' + head + "</div>" +
      '<div class="cols">' +
      '<div class="col left">' + draft + wrong + blank + "</div>" +
      '<div class="col right">' + point + reason + sol + improve + answer + "</div>" +
      "</div></section>";
  }

  function isFill(ta) {
    return ta.dataset && ta.dataset.text &&
      ta.dataset.text.slice(-9) === ":solution";
  }

  function autosize(ta) {
    if (isFill(ta)) return;
    if (!ta.offsetParent) return;          /* 隐藏的分页先跳过，显示出来再量 */
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + "px";
  }

  function renderAll() {
    pages.innerHTML = state.cards.map(sheetHTML).join("");
    state.cards.forEach(function (c) {
      IMG_KEYS.forEach(function (k) { renderThumbs(c.id + ":" + k); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("#pages textarea.ta"), autosize);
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

  function printSheet(card) {
    var L = FORM.labels;

    function imgs(list) {
      if (!list || !list.length) return '<div class="ph">（未贴图）</div>';
      return '<div class="imgs' + (list.length > 1 ? " multi" : "") + '">' +
        list.map(function (s) { return '<img src="' + s + '" alt="">'; }).join("") +
        "</div>";
    }

    function val(s) {
      return (s && s.trim())
        ? '<div class="val">' + esc(s) + "</div>"
        : '<div class="val empty">—</div>';
    }

    function box(s, cls) {
      return (s && s.trim())
        ? '<div class="val-box' + (cls ? " " + cls : "") + '">' + esc(s) + "</div>"
        : '<div class="val-box empty' + (cls ? " " + cls : "") + '">—</div>';
    }

    var checks = FORM.reasons.map(function (r) {
      var on = card.reasons.indexOf(r) >= 0;
      return '<span class="ck"><i class="bx' + (on ? " on" : "") + '"></i>' + esc(r) + "</span>";
    }).join("");

    var other = (card.text.reasonOther || "").trim();

    var hasImg = card.images.solution.length > 0;
    var hasTxt = (card.text.solution || "").trim().length > 0;
    var solBody;
    if (card.solMode === "image" && hasImg) solBody = imgs(card.images.solution);
    else if (hasTxt) solBody = box(card.text.solution, "fill");
    else if (hasImg) solBody = imgs(card.images.solution);
    else solBody = '<div class="val empty">—</div>';

    return '<section class="sheet">' +
      '<div class="doc-head">' +
      '<span class="doc-f"><span class="doc-k">Grade:</span><span class="doc-v">' + esc(state.grade) + "</span></span>" +
      '<span class="doc-f"><span class="doc-k">Unit:</span><span class="doc-v">' + esc(state.unit) + "</span></span>" +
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
      '<div class="c-b">' + box(card.text.point) + "</div></div>" +

      '<div class="c c-reason">' +
      '<div class="c-h"><span class="t-red">' + esc(L.reason) + "</span></div>" +
      '<div class="c-b"><div class="checks">' + checks + "</div>" +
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

  function buildPrint() {
    document.getElementById("print-root").innerHTML = state.cards.map(printSheet).join("");
  }

  function exportPDF() {
    buildPrint();

    var imgs = Array.prototype.slice.call(document.querySelectorAll("#print-root img"));
    var waits = imgs.map(function (im) {
      if (im.complete && im.naturalWidth) return Promise.resolve();
      return new Promise(function (r) { im.onload = r; im.onerror = r; });
    });

    var btn = document.getElementById("exportBtn");
    btn.disabled = true;
    btn.textContent = "准备中…";

    setTimeout(function () {
      Promise.all(waits).then(function () {
        btn.disabled = false;
        btn.textContent = "导出 PDF";
        window.print();
      });
    }, 60);
  }

  /* ---------------- 事件 ---------------- */

  pages.addEventListener("click", function (e) {
    var sb = e.target.closest("[data-solmode]");
    if (sb) {
      var cardEl = sb.closest("[data-sol]");
      var card = findCard(cardEl.getAttribute("data-sol"));
      if (!card) return;
      card.solMode = sb.getAttribute("data-solmode");
      cardEl.classList.remove("mode-text", "mode-image");
      cardEl.classList.add("mode-" + card.solMode);
      Array.prototype.forEach.call(cardEl.querySelectorAll("[data-solmode]"), function (b) {
        b.classList.toggle("on", b.getAttribute("data-solmode") === card.solMode);
      });
      save();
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

  pages.addEventListener("keydown", function (e) {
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

  pages.addEventListener("input", function (e) {
    var t = e.target;

    if (t.dataset && t.dataset.text) {
      var p = t.dataset.text.split(":");
      var card = findCard(p[0]);
      if (card) {
        card.text[p[1]] = t.value;
        if (t.tagName === "TEXTAREA") autosize(t);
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
    state.cards.push(emptyCard());
    renderAll();
    save();
    var sheets = document.querySelectorAll(".sheet");
    if (sheets.length) sheets[sheets.length - 1].scrollIntoView({ behavior: "smooth", block: "start" });
  });

  document.getElementById("clearBtn").addEventListener("click", function () {
    if (!confirm("清空所有内容？这一步不能撤销。")) return;
    state = defaultState();
    try { localStorage.removeItem(STORE); } catch (e) {}
    renderAll();
    window.scrollTo({ top: 0 });
  });

  document.getElementById("exportBtn").addEventListener("click", exportPDF);

  window.addEventListener("resize", function () {
    Array.prototype.forEach.call(document.querySelectorAll("#pages textarea.ta"), autosize);
  });

  /* ---------------- 启动 ---------------- */

  load();
  renderPoints();
  renderAll();
})();