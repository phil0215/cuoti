/* ============================================================
   cuoti —— 表单填写 + 导出 PDF
   逻辑都在这一个文件里，一般不用改，改 config.js 就够了
   ============================================================ */

(function () {
  "use strict";

  var STORE_KEY = "cuoti:form:v1";
  var MAX_SIDE = 1600;      // 图片长边压到多少像素，够 A4 打印且体积小
  var JPEG_Q = 0.9;

  var state = { text: {}, images: {} };
  var activeImagesId = null;
  var saveTimer = null;

  /* ---------------- 工具 ---------------- */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function allQuestions() {
    var out = [];
    (FORM.sections || []).forEach(function (sec) {
      (sec.questions || []).forEach(function (q) { out.push(q); });
    });
    return out;
  }

  /* ---------------- 存取 ---------------- */

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && typeof d === "object") {
        state.text = d.text || {};
        state.images = d.images || {};
      }
    } catch (e) { /* 忽略损坏的存档 */ }
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(state));
        var s = document.getElementById("saveState");
        if (s) s.textContent = "已自动保存";
      } catch (e) {
        var s2 = document.getElementById("saveState");
        if (s2) s2.textContent = "本地空间不足，图片可能没存下";
      }
    }, 400);
  }

  /* ---------------- 图片处理 ---------------- */

  function compress(img) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));

    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff";           // 透明区域填白，打印不发黑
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

  function addFiles(qid, files) {
    var q = allQuestions().filter(function (x) { return x.id === qid; })[0];
    var limit = (q && q.max) || 9;
    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return /^image\//.test(f.type);
    });
    if (!list.length) return;

    var current = state.images[qid] || [];
    var room = limit - current.length;
    if (room <= 0) {
      alert("这题最多 " + limit + " 张图");
      return;
    }
    list = list.slice(0, room);

    Promise.all(list.map(readFile)).then(function (urls) {
      state.images[qid] = (state.images[qid] || []).concat(urls.filter(Boolean));
      renderThumbs(qid);
      save();
    }).catch(function () {
      alert("有图片读不出来，换一张试试");
    });
  }

  function renderThumbs(qid) {
    var wrap = document.querySelector('[data-thumbs="' + qid + '"]');
    if (!wrap) return;
    wrap.innerHTML = "";
    (state.images[qid] || []).forEach(function (src, i) {
      var t = el("div", "thumb");
      var img = el("img");
      img.src = src;
      img.alt = "";
      var del = el("button", "thumb-del", "×");
      del.type = "button";
      del.setAttribute("aria-label", "删除这张图");
      del.addEventListener("click", function (e) {
        e.stopPropagation();
        state.images[qid].splice(i, 1);
        renderThumbs(qid);
        save();
      });
      t.appendChild(img);
      t.appendChild(del);
      wrap.appendChild(t);
    });
  }

  /* ---------------- 渲染表单 ---------------- */

  function autosize(ta) {
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + "px";
  }

  function buildQuestion(q, index) {
    var box = el("div", "q");
    box.setAttribute("data-q", q.id);

    var label = el("label", "q-label");
    label.appendChild(el("span", "q-num", String(index)));
    label.appendChild(el("span", null, q.label || ""));
    box.appendChild(label);

    if (q.type === "images") {
      var drop = el("div", "drop");
      drop.tabIndex = 0;
      drop.setAttribute("role", "button");
      drop.appendChild(el("p", "drop-main", "点击或拖入图片"));
      drop.appendChild(el("p", "drop-sub", q.hint || "也可以 Ctrl+V 直接粘贴截图"));

      var input = el("input");
      input.type = "file";
      input.accept = "image/*";
      input.multiple = true;
      input.hidden = true;
      drop.appendChild(input);

      drop.addEventListener("click", function () {
        activeImagesId = q.id;
        input.click();
      });
      drop.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activeImagesId = q.id;
          input.click();
        }
      });
      input.addEventListener("change", function () {
        addFiles(q.id, input.files);
        input.value = "";
      });

      ["dragenter", "dragover"].forEach(function (t) {
        drop.addEventListener(t, function (e) {
          e.preventDefault();
          drop.classList.add("is-over");
        });
      });
      ["dragleave", "dragend"].forEach(function (t) {
        drop.addEventListener(t, function () {
          drop.classList.remove("is-over");
        });
      });
      drop.addEventListener("drop", function (e) {
        e.preventDefault();
        drop.classList.remove("is-over");
        activeImagesId = q.id;
        addFiles(q.id, e.dataTransfer.files);
      });

      box.appendChild(drop);

      var thumbs = el("div", "thumbs");
      thumbs.setAttribute("data-thumbs", q.id);
      box.appendChild(thumbs);

      if (q.hint && q.hint !== "也可以 Ctrl+V 直接粘贴截图") {
        // hint 已在 dropzone 内展示，这里不重复
      }

      setTimeout(function () { renderThumbs(q.id); }, 0);
      return box;
    }

    var field;
    if (q.type === "textarea") {
      field = el("textarea", "field");
      field.rows = q.rows || 3;
    } else {
      field = el("input", "field");
      field.type = "text";
    }
    field.placeholder = q.placeholder || "";
    field.value = state.text[q.id] || "";

    field.addEventListener("input", function () {
      state.text[q.id] = field.value;
      if (field.tagName === "TEXTAREA") autosize(field);
      save();
    });

    box.appendChild(field);
    if (field.tagName === "TEXTAREA") setTimeout(function () { autosize(field); }, 0);
    return box;
  }

  function renderForm() {
    var root = document.getElementById("form");
    root.innerHTML = "";

    document.getElementById("formTitle").textContent = FORM.title || "表单";
    document.getElementById("formSub").textContent = FORM.subtitle || "";

    var n = 0;
    (FORM.sections || []).forEach(function (sec) {
      var s = el("section", "section");
      s.appendChild(el("h2", "section-title", sec.title || ""));
      (sec.questions || []).forEach(function (q) {
        n += 1;
        s.appendChild(buildQuestion(q, n));
      });
      root.appendChild(s);
    });
  }

  /* ---------------- 生成打印内容 ---------------- */

  function two(n) { return n < 10 ? "0" + n : String(n); }

  function buildPrint() {
    var root = document.getElementById("print-root");
    var d = new Date();
    var dateStr = d.getFullYear() + "." + two(d.getMonth() + 1) + "." + two(d.getDate());

    var h = ['<div class="sheet">'];
    h.push('<div class="sheet-head">');
    if (FORM.showDate !== false) h.push('<span class="sheet-date">' + dateStr + "</span>");
    h.push("<h1>" + esc(FORM.title || "") + "</h1>");
    if (FORM.subtitle) h.push('<p class="sheet-sub">' + esc(FORM.subtitle) + "</p>");
    h.push("</div>");

    var n = 0;
    (FORM.sections || []).forEach(function (sec) {
      h.push('<div class="sheet-sec">');
      h.push("<h2>" + esc(sec.title || "") + "</h2>");
      (sec.questions || []).forEach(function (q) {
        n += 1;
        h.push('<div class="pq">');
        h.push('<div class="pq-label">' + n + ". " + esc(q.label || "") + "</div>");

        if (q.type === "images") {
          var imgs = state.images[q.id] || [];
          if (imgs.length) {
            h.push('<div class="pq-imgs">');
            imgs.forEach(function (src) { h.push('<img src="' + src + '" alt="">'); });
            h.push("</div>");
          } else {
            h.push('<p class="pq-body empty">— 未附图片 —</p>');
          }
        } else {
          var v = (state.text[q.id] || "").trim();
          if (v) h.push('<p class="pq-body">' + esc(v) + "</p>");
          else h.push('<p class="pq-body empty">— 未填写 —</p>');
        }

        h.push("</div>");
      });
      h.push("</div>");
    });
    h.push("</div>");

    root.innerHTML = h.join("");
  }

  function exportPDF() {
    buildPrint();

    var imgs = Array.prototype.slice.call(
      document.querySelectorAll("#print-root img")
    );
    var waits = imgs.map(function (im) {
      if (im.complete) return Promise.resolve();
      return new Promise(function (r) { im.onload = r; im.onerror = r; });
    });

    var btn = document.getElementById("exportBtn");
    btn.disabled = true;
    btn.textContent = "准备中…";

    Promise.all(waits).then(function () {
      btn.disabled = false;
      btn.textContent = "导出 PDF";
      window.print();
    });
  }

  /* ---------------- 事件 ---------------- */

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

    var ids = allQuestions()
      .filter(function (q) { return q.type === "images"; })
      .map(function (q) { return q.id; });
    if (!ids.length) return;
    var target = activeImagesId && ids.indexOf(activeImagesId) !== -1 ? activeImagesId : ids[0];
    activeImagesId = target;
    addFiles(target, files);
  });

  ["dragenter", "dragover", "drop"].forEach(function (t) {
    document.addEventListener(t, function (e) { e.preventDefault(); });
  });

  window.addEventListener("resize", function () {
    Array.prototype.forEach.call(document.querySelectorAll("textarea.field"), autosize);
  });

  document.getElementById("exportBtn").addEventListener("click", exportPDF);

  document.getElementById("clearBtn").addEventListener("click", function () {
    if (!confirm("清空所有已填内容？")) return;
    state = { text: {}, images: {} };
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
    renderForm();
    document.getElementById("saveState").textContent = "已清空";
  });

  /* ---------------- 启动 ---------------- */

  load();
  renderForm();
})();