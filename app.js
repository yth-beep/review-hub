(() => {
  "use strict";

  const DATA = window.REVIEW_DATA;
  const root = document.getElementById("app");
  const live = document.getElementById("live");
  if (!DATA || !root) return;

  const STORAGE_KEY = "reviewHub.v1";
  const subjectMap = new Map(DATA.subjects.map((subject) => [subject.id, subject]));
  const questionsBySubject = new Map(
    DATA.subjects.map((subject) => [
      subject.id,
      DATA.questions.filter((question) => question.subject === subject.id),
    ]),
  );
  const questionMap = new Map(DATA.questions.map((question) => [question.id, question]));
  const validSubject = (id) => subjectMap.has(id);

  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
  } catch (_) {
    saved = {};
  }

  const hashSubject = decodeURIComponent(location.hash.slice(1));
  const preferredSubject = validSubject(hashSubject)
    ? hashSubject
    : validSubject(saved.subjectId)
      ? saved.subjectId
      : "database";

  const state = {
    subjectId: preferredSubject,
    answers: saved.answers && typeof saved.answers === "object" ? saved.answers : {},
    opened: saved.opened && typeof saved.opened === "object" ? saved.opened : {},
    lastPositions: saved.lastPositions && typeof saved.lastPositions === "object" ? saved.lastPositions : {},
    theme:
      saved.theme ||
      (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    chapter: "all",
    kind: "all",
    status: "all",
    search: "",
    limit: 24,
    openPanels: {},
    resources: {},
    pendingFocus: null,
    scrollTrackingEnabled: false,
    suppressScrollTracking: false,
  };

  let toastTimer = 0;
  let suppressScrollTimer = 0;
  let scrollTrackTimer = 0;
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.setAttribute("role", "status");
  document.body.appendChild(toast);

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          subjectId: state.subjectId,
          answers: state.answers,
          opened: state.opened,
          lastPositions: state.lastPositions,
          theme: state.theme,
        }),
      );
    } catch (_) {
      // Private browsing or file-origin policies may disable persistence.
    }
  }

  function announce(message) {
    live.textContent = "";
    window.setTimeout(() => {
      live.textContent = message;
    }, 20);
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 1800);
  }

  function currentSubject() {
    return subjectMap.get(state.subjectId);
  }

  function currentQuestions() {
    return questionsBySubject.get(state.subjectId) || [];
  }

  function isChoice(question) {
    return question.type === "single" || question.type === "tf";
  }

  function isAttempted(question) {
    return isChoice(question) ? Boolean(state.answers[question.id]) : Boolean(state.opened[question.id]);
  }

  function firstUnanswered(questions) {
    return questions.find((question) => !isAttempted(question)) || null;
  }

  function questionPosition(questions, id) {
    const index = questions.findIndex((question) => question.id === id);
    return index >= 0 ? index + 1 : null;
  }

  function rememberPosition(id) {
    const question = questionMap.get(id);
    if (!question) return;
    state.lastPositions[question.subject] = id;
  }

  function statsFor(questions) {
    let attempted = 0;
    let graded = 0;
    let correct = 0;
    let wrong = 0;
    for (const question of questions) {
      if (isAttempted(question)) attempted += 1;
      if (isChoice(question) && state.answers[question.id]) {
        const record = state.answers[question.id];
        if (typeof record.correct === "boolean") {
          graded += 1;
          if (record.correct) correct += 1;
          else wrong += 1;
        }
      }
    }
    return {
      total: questions.length,
      attempted,
      graded,
      correct,
      wrong,
      progress: questions.length ? Math.round((attempted / questions.length) * 100) : 0,
      accuracy: graded ? Math.round((correct / graded) * 100) : null,
    };
  }

  function chaptersFor(questions) {
    return [...new Set(questions.map((question) => question.chapter))];
  }

  function typesFor(questions) {
    const seen = new Map();
    for (const question of questions) {
      if (!seen.has(question.typeGroup)) {
        seen.set(question.typeGroup, { value: question.typeGroup, label: question.kindLabel });
      }
    }
    const order = ["choice", "tf", "fill", "program", "short", "case", "subjective"];
    return [...seen.values()].sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
  }

  function filterQuestions() {
    const query = state.search.trim().toLocaleLowerCase("zh-CN");
    return currentQuestions().filter((question) => {
      if (state.chapter !== "all" && question.chapter !== state.chapter) return false;
      if (state.kind !== "all" && question.typeGroup !== state.kind) return false;
      if (state.status === "todo" && isAttempted(question)) return false;
      if (state.status === "wrong") {
        const record = state.answers[question.id];
        if (!record || record.correct !== false) return false;
      }
      if (query) {
        const haystack = [
          question.kindLabel,
          question.chapter,
          ...question.stemBlocks.map((block) => block.text || ""),
          ...question.options.map((option) => option.text),
        ]
          .join("\n")
          .toLocaleLowerCase("zh-CN");
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }

  function subjectHash(subjectId) {
    if (location.hash.slice(1) !== subjectId) {
      history.replaceState(null, "", `#${subjectId}`);
    }
  }

  function suppressScrollTrackingFor(milliseconds = 1100) {
    state.suppressScrollTracking = true;
    window.clearTimeout(suppressScrollTimer);
    suppressScrollTimer = window.setTimeout(() => {
      state.suppressScrollTracking = false;
    }, milliseconds);
  }

  function jumpToQuestion(id) {
    const question = questionMap.get(id);
    if (!question || question.subject !== state.subjectId) return;
    const questions = currentQuestions();
    const index = questions.findIndex((item) => item.id === id);
    if (index < 0) return;
    state.chapter = "all";
    state.kind = "all";
    state.status = "all";
    state.search = "";
    state.limit = Math.max(24, Math.ceil((index + 1) / 24) * 24);
    rememberPosition(id);
    saveState();
    suppressScrollTrackingFor(1400);
    render();
    window.requestAnimationFrame(() => {
      const card = document.getElementById(`card-${id}`);
      if (!card) return;
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      card.classList.add("is-jump-target");
      window.setTimeout(() => card.classList.remove("is-jump-target"), 1900);
      announce(`已定位到第 ${index + 1} 题。`);
    });
  }

  function selectSubject(subjectId) {
    if (!validSubject(subjectId)) return;
    state.subjectId = subjectId;
    state.chapter = "all";
    state.kind = "all";
    state.status = "all";
    state.search = "";
    state.limit = 24;
    state.openPanels = {};
    state.resources = {};
    subjectHash(subjectId);
    saveState();
    suppressScrollTrackingFor(900);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
    centerActiveSubjectTab(false);
  }

  function centerActiveSubjectTab(smooth = true) {
    const nav = document.querySelector(".subject-tabs");
    const active = nav && nav.querySelector(".subject-tab.is-active");
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const target = active.offsetLeft - (nav.clientWidth - active.clientWidth) / 2;
    nav.scrollTo({ left: Math.max(0, target), behavior: smooth ? "smooth" : "auto" });
  }

  function topbarMarkup() {
    const themeLabel = state.theme === "dark" ? "切换到浅色主题" : "切换到深色主题";
    return `
      <header class="topbar">
        <div class="topbar-inner">
          <div class="brand" aria-label="四科复习舱">
            <span class="brand-mark" aria-hidden="true">复</span>
            <div class="brand-copy">
              <strong>四科复习舱</strong>
              <span>${DATA.meta.totalQuestions} 道可练题 · 离线可用</span>
            </div>
          </div>
          <div class="top-actions">
            <span class="local-pill">作答进度保存在本机</span>
            <button class="icon-button" type="button" data-action="theme" aria-label="${themeLabel}" title="${themeLabel}">${state.theme === "dark" ? "☀" : "☾"}</button>
          </div>
        </div>
      </header>`;
  }

  function subjectTabsMarkup() {
    return DATA.subjects
      .map((subject) => {
        const count = questionsBySubject.get(subject.id).length;
        const active = subject.id === state.subjectId;
        return `
          <button
            class="subject-tab ${active ? "is-active" : ""} ${subject.available ? "" : "is-locked"}"
            type="button"
            data-action="subject"
            data-id="${subject.id}"
            style="--tab-accent:${subject.accent}"
            aria-pressed="${active}">
            <span class="subject-monogram" aria-hidden="true">${subject.short}</span>
            <span class="subject-tab-copy">
              <strong>${escapeHtml(subject.name)}</strong>
              <span>${subject.available ? `${count} 题` : "待导入"}</span>
            </span>
          </button>`;
      })
      .join("");
  }

  function heroMarkup(subject) {
    const titles = {
      database: "把数据库练成<em>一张图</em>",
      oop: "让 Java <em>跑起来</em>",
      "computer-org": "把组成原理<em>连成系统</em>",
      network: "沿协议栈，<em>一层层学</em>",
    };
    const count = questionsBySubject.get(subject.id).length;
    return `
      <section class="hero" aria-labelledby="pageTitle">
        <div class="hero-top">
          <div>
            <p class="eyebrow">${escapeHtml(subject.eyebrow)}</p>
            <h1 id="pageTitle">${titles[subject.id] || escapeHtml(subject.name)}</h1>
            <p class="hero-lead">${escapeHtml(subject.description)}</p>
          </div>
          <div class="hero-count" aria-label="${subject.available ? `共 ${count} 题` : "题库待导入"}">
            <strong>${subject.available ? count : "—"}</strong>
            <span>${subject.available ? "QUESTIONS" : "LOCKED"}</span>
          </div>
        </div>
        <nav class="subject-tabs" aria-label="选择科目">${subjectTabsMarkup()}</nav>
      </section>`;
  }

  function resumeActionsMarkup(questions, stats) {
    const completed = stats.total > 0 && stats.attempted === stats.total;
    const next = firstUnanswered(questions);
    const lastId = state.lastPositions[state.subjectId];
    const lastPosition = lastId ? questionPosition(questions, lastId) : null;
    const actions = [];
    if (completed) {
      actions.push(`<span class="completion-pill">已完成</span>`);
      actions.push(
        `<button class="primary-button resume-primary" type="button" data-action="show-wrong" ${stats.wrong ? "" : "disabled"}>只看错题${stats.wrong ? `（${stats.wrong}）` : ""}</button>`,
      );
      actions.push(
        `<button class="ghost-button resume-secondary" type="button" data-action="restart-subject">从第一题重做</button>`,
      );
    } else if (next) {
      const nextPosition = questionPosition(questions, next.id);
      actions.push(
        `<button class="primary-button resume-primary" type="button" data-action="continue-first">${stats.attempted ? "继续练习" : "开始练习"} · 第 ${nextPosition} 题</button>`,
      );
    }
    if (lastPosition && (!next || lastId !== next.id)) {
      actions.push(
        `<button class="ghost-button resume-secondary" type="button" data-action="jump-last">回到上次位置 · 第 ${lastPosition} 题</button>`,
      );
    }
    return actions.length ? `<div class="resume-actions">${actions.join("")}</div>` : "";
  }

  function dashboardMarkup(questions) {
    const stats = statsFor(questions);
    const accuracy = stats.accuracy === null ? "—" : `${stats.accuracy}%`;
    const completed = stats.total > 0 && stats.attempted === stats.total;
    return `
      <section class="dashboard" aria-label="本科练习进度">
        <div class="panel progress-panel">
          <div class="progress-ring" id="progressRing" style="--p:${stats.progress}" aria-label="已完成 ${stats.progress}%"><strong id="progressValue">${stats.progress}%</strong></div>
          <div class="progress-copy">
            <h2 id="progressTitle">${completed ? "本科练习已完成" : "本机练习进度"}</h2>
            <p id="progressCopy">${completed ? `已完成 ${stats.total} / ${stats.total} 题，可回顾错题或重新开始。` : `已练 ${stats.attempted} / ${stats.total} 题，进度只保存在当前浏览器。`}</p>
            <div class="progress-track" aria-hidden="true"><i id="progressBar" style="width:${stats.progress}%"></i></div>
            ${resumeActionsMarkup(questions, stats)}
          </div>
        </div>
        <div class="panel stat-grid">
          <div class="stat"><strong id="statAttempted">${stats.attempted}</strong><span>已练题目</span></div>
          <div class="stat good"><strong id="statAccuracy">${accuracy}</strong><span>选择正确率</span></div>
          <div class="stat bad"><strong id="statWrong">${stats.wrong}</strong><span>选择错题</span></div>
        </div>
      </section>`;
  }

  function filtersMarkup(questions) {
    const chapters = chaptersFor(questions);
    const types = typesFor(questions);
    const hasFilters =
      state.chapter !== "all" || state.kind !== "all" || state.status !== "all" || state.search.trim();
    return `
      <div class="panel filter-panel" aria-label="筛选题目">
        <div class="search-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg>
          <input class="search-input" id="searchInput" type="search" autocomplete="off" placeholder="搜索题干、选项或章节" value="${escapeHtml(state.search)}" aria-label="搜索题目">
          <button class="search-clear" id="searchClear" type="button" data-action="clear-search" aria-label="清空搜索" ${state.search ? "" : "hidden"}>×</button>
        </div>
        <select class="filter-select" id="chapterFilter" data-kind="chapter" aria-label="按章节筛选">
          <option value="all">全部章节</option>
          ${chapters
            .map(
              (chapter) =>
                `<option value="${escapeHtml(chapter)}" ${state.chapter === chapter ? "selected" : ""}>${escapeHtml(chapter)}</option>`,
            )
            .join("")}
        </select>
        <select class="filter-select" id="kindFilter" data-kind="type" aria-label="按题型筛选">
          <option value="all" ${state.kind === "all" ? "selected" : ""}>全部题型</option>
          ${types
            .map(
              (type) =>
                `<option value="${escapeHtml(type.value)}" ${state.kind === type.value ? "selected" : ""}>${escapeHtml(type.label)}</option>`,
            )
            .join("")}
        </select>
        <select class="filter-select" id="statusFilter" data-kind="status" aria-label="按练习状态筛选">
          <option value="all" ${state.status === "all" ? "selected" : ""}>全部状态</option>
          <option value="todo" ${state.status === "todo" ? "selected" : ""}>只看未练</option>
          <option value="wrong" ${state.status === "wrong" ? "selected" : ""}>只看错题</option>
        </select>
        <button class="ghost-button" type="button" data-action="clear-filters" ${hasFilters ? "" : "disabled"}>清空筛选</button>
      </div>`;
  }

  function renderBlocks(blocks) {
    return blocks
      .map((block) => {
        if (block.type === "text") {
          const text = block.text || "";
          const codeLike = text.includes("\n") && /[{};]/.test(text) && text.length > 90;
          return codeLike
            ? `<pre class="embedded-code">${escapeHtml(text)}</pre>`
            : `<p class="stem-text">${escapeHtml(text)}</p>`;
        }
        if (block.type === "heading") return `<h4 class="stem-heading">${escapeHtml(block.text)}</h4>`;
        if (block.type === "code") {
          return `
            <div class="code-shell">
              <div class="code-head"><span>${escapeHtml(block.lang || "CODE")}</span><button class="copy-button" type="button" data-action="copy">复制代码</button></div>
              <pre><code>${escapeHtml(block.text || "")}</code></pre>
            </div>`;
        }
        if (block.type === "table") return renderTable(block.rows);
        if (block.type === "image") {
          return `<img class="diagram-image" src="${block.src}" alt="${escapeHtml(block.alt || "题目配图")}" loading="lazy">`;
        }
        return "";
      })
      .join("");
  }

  function renderTable(rows) {
    if (!Array.isArray(rows) || !rows.length) return "";
    const [header, ...body] = rows;
    return `
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${header.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("")}</tr></thead>
          <tbody>${body
            .map(
              (row) =>
                `<tr>${row.map((cell) => `<td>${cell === null || cell === undefined ? "NULL" : escapeHtml(cell)}</td>`).join("")}</tr>`,
            )
            .join("")}</tbody>
        </table>
      </div>`;
  }

  function resourcesMarkup(question) {
    if (!question.resourceRefs || !question.resourceRefs.length) return "";
    const open = Boolean(state.resources[question.id]);
    let content = "";
    if (open) {
      content = `<div class="resource-content">${question.resourceRefs
        .map((ref) => {
          const table = DATA.tables[ref];
          if (!table) return "";
          return `
            <div class="resource-title"><strong>${escapeHtml(table.name || ref)}</strong><code>${escapeHtml(ref)}</code></div>
            <pre class="embedded-code">${escapeHtml(table.schema || "")}</pre>
            ${table.data ? renderTable(table.data) : ""}`;
        })
        .join("")}</div>`;
    }
    return `
      <div class="resource-block">
        <button class="ghost-button resource-toggle" type="button" data-action="toggle-resource" data-id="${question.id}" aria-expanded="${open}">
          <span>本题涉及的数据表（${question.resourceRefs.length}）</span><span aria-hidden="true">${open ? "收起" : "展开"}</span>
        </button>
        ${content}
      </div>`;
  }

  function optionClass(question, value) {
    const record = state.answers[question.id];
    if (!record) return "";
    const picked = record.picked;
    const correct = question.answer.correct;
    if (!correct) return value === picked ? "is-disputed is-answered" : "is-muted is-answered";
    if (value === correct) return "is-correct is-answered";
    if (value === picked) return "is-wrong is-answered";
    return "is-revealed-correct is-muted is-answered";
  }

  function optionMark(question, value) {
    const record = state.answers[question.id];
    if (!record) return "";
    const correct = question.answer.correct;
    if (!correct) return value === record.picked ? "!" : "";
    if (value === correct) return "✓";
    if (value === record.picked) return "×";
    return "";
  }

  function optionsMarkup(question) {
    const record = state.answers[question.id];
    const picked = record ? record.picked : null;
    return `
      <div class="options" role="radiogroup" aria-labelledby="stem-${question.id}">
        ${question.options
          .map((option) => {
            const selected = picked === option.value;
            return `
              <button
                class="option ${optionClass(question, option.value)}"
                type="button"
                role="radio"
                aria-checked="${selected}"
                data-action="choose"
                data-id="${question.id}"
                data-value="${escapeHtml(option.value)}">
                <span class="option-key" aria-hidden="true">${escapeHtml(option.value)}</span>
                <span class="option-text">${escapeHtml(option.text)}</span>
                <span class="option-mark" aria-hidden="true">${optionMark(question, option.value)}</span>
              </button>`;
          })
          .join("")}
      </div>`;
  }

  function answerBodyMarkup(question) {
    const answer = question.answer;
    let answerMarkup = "";
    if (Array.isArray(answer.groups) && answer.groups.length) {
      answerMarkup = answer.groups
        .map((group, index) => {
          const alternatives = group.slice(1);
          const prefix = answer.groups.length > 1 ? `空${index + 1}：` : "";
          return `<div><strong>${prefix}</strong>${escapeHtml(group[0])}${
            alternatives.length ? `<span class="alt">也可写：${escapeHtml(alternatives.join(" / "))}</span>` : ""
          }</div>`;
        })
        .join("");
    } else if (answer.format === "code") {
      answerMarkup = `
        <div class="code-shell">
          <div class="code-head"><span>${question.kind === "sql" ? "SQL" : "JAVA"}</span><button class="copy-button" type="button" data-action="copy">复制</button></div>
          <pre><code>${escapeHtml(answer.text || "")}</code></pre>
        </div>`;
    } else {
      answerMarkup = `<div class="answer-answer ${String(answer.text || "").length > 90 ? "is-long" : ""}">${escapeHtml(answer.text || "")}</div>`;
    }

    const sample = answer.sample
      ? `<div class="answer-label">${escapeHtml(answer.sample.label || "样例结果")}</div>${renderTable(answer.sample.rows)}`
      : "";
    const explanation = answer.explanation
      ? `<div class="answer-label">解析</div><div class="answer-explanation">${escapeHtml(answer.explanation)}</div>`
      : "";
    return `
      <div class="answer-label">${isChoice(question) ? "答案" : "参考答案"}</div>
      ${answerMarkup}
      ${explanation}
      ${sample}`;
  }

  function answerPanelMarkup(question) {
    let stateClass = "neutral";
    let statusClass = "neutral";
    let icon = "参";
    let status = "已展开参考答案";
    if (isChoice(question)) {
      const record = state.answers[question.id];
      if (!record) return "";
      if (!question.answer.correct) {
        stateClass = "is-warn";
        statusClass = "warn";
        icon = "!";
        status = "本题存在争议，不设唯一正确选项";
      } else if (record.correct) {
        stateClass = "is-good";
        statusClass = "good";
        icon = "✓";
        status = "回答正确";
      } else {
        stateClass = "is-bad";
        statusClass = "bad";
        icon = "×";
        status = "回答错误";
      }
    }
    const resetLabel = isChoice(question) ? "重做本题" : "移出已练";
    return `
      <section class="answer-panel ${stateClass}" aria-label="答案与解析" data-answer="${question.id}">
        <div class="answer-status ${statusClass}"><span class="answer-status-icon" aria-hidden="true"><span>${icon}</span></span>${status}</div>
        ${answerBodyMarkup(question)}
        <div class="answer-actions">
          <button class="text-button" type="button" data-action="reset-question" data-id="${question.id}">${resetLabel}</button>
        </div>
      </section>`;
  }

  function questionCardMarkup(question, sequence) {
    const choice = isChoice(question);
    const record = state.answers[question.id];
    const attempted = isAttempted(question);
    const cardState = choice && record ? (record.correct === true ? "is-correct" : record.correct === false ? "is-wrong" : "") : attempted ? "is-written-done" : "";
    const panelOpen =
      choice && record ? Boolean(state.openPanels[question.id]) : !choice && state.openPanels[question.id] && state.opened[question.id];
    const toggleButton =
      choice && !record
        ? ""
        : `<div class="answer-toolbar"><button class="soft-button answer-toggle" type="button" data-action="toggle-reveal" data-id="${question.id}" aria-expanded="${Boolean(panelOpen)}">${panelOpen ? "收起答案与解析" : "显示答案与解析"}</button></div>`;
    const originBadge = question.origin ? `<span class="badge flag-badge">参考解答</span>` : "";
    const disputedBadge = question.disputed ? `<span class="badge flag-badge">题目有争议</span>` : "";
    return `
      <article class="question-card ${cardState}" id="card-${question.id}" data-question="${question.id}">
        <header class="q-head">
          <span class="q-index">#${String(sequence).padStart(3, "0")}</span>
          <span class="badge badge-kind">${escapeHtml(question.kindLabel)}</span>
          <span class="badge badge-chapter">${escapeHtml(question.chapter)}</span>
          ${originBadge}${disputedBadge}
          ${question.points ? `<span class="badge badge-points">${escapeHtml(question.points)}</span>` : ""}
        </header>
        <div class="question-body" id="stem-${question.id}">${renderBlocks(question.stemBlocks)}</div>
        ${resourcesMarkup(question)}
        ${choice ? optionsMarkup(question) : ""}
        ${toggleButton}
        ${panelOpen ? answerPanelMarkup(question) : ""}
      </article>`;
  }

  function questionRegionMarkup(filtered, allQuestions) {
    const visible = filtered.slice(0, state.limit);
    const sequenceMap = new Map(allQuestions.map((question, index) => [question.id, index + 1]));
    const activeParts = [];
    if (state.chapter !== "all") activeParts.push(state.chapter);
    if (state.kind !== "all") {
      activeParts.push(typesFor(allQuestions).find((type) => type.value === state.kind)?.label || state.kind);
    }
    if (state.status !== "all") activeParts.push(state.status === "todo" ? "未练" : "错题");
    if (state.search.trim()) activeParts.push(`“${state.search.trim()}”`);
    const remaining = filtered.length - visible.length;
    return `
      <div id="resultMeta" class="result-meta">
        <span><strong>${filtered.length}</strong> / ${allQuestions.length} 题${activeParts.length ? ` · ${escapeHtml(activeParts.join(" · "))}` : ""}</span>
        <span>为保持手机流畅，每次显示 24 题</span>
      </div>
      ${
        filtered.length
          ? `<div class="question-list">${visible.map((question) => questionCardMarkup(question, sequenceMap.get(question.id))).join("")}</div>`
          : `<div class="empty-state"><div class="empty-icon">0</div><h2>没有符合条件的题目</h2><p class="empty-lead">换一个关键词，或清空筛选条件后再看看。</p><div class="empty-actions"><button class="primary-button" type="button" data-action="clear-filters">清空筛选</button></div></div>`
      }
      ${
        remaining > 0
          ? `<div class="load-more-wrap"><button class="soft-button load-more" type="button" data-action="load-more">再显示 ${Math.min(24, remaining)} 题（还剩 ${remaining} 题）</button></div>`
          : ""
      }`;
  }

  function unavailableMarkup(subject) {
    return `
      <section class="empty-state" aria-labelledby="lockedTitle">
        <div class="empty-icon" aria-hidden="true">${subject.short}</div>
        <p class="eyebrow">来源需要登录授权</p>
        <h2 id="lockedTitle">这科还没有可离线整理的题目正文</h2>
        <p class="empty-lead">你给出的 Pintia 链接会先进入登录后的题库页面，公开请求只能返回登录入口。为了避免把猜测题或错误内容混进复习资料，这里保留独立入口，等待导入真实题面。</p>
        <ol class="import-steps">
          <li><span class="step-num">1</span><span>在已登录的 Edge 页面中打开对应题型，将页面另存为 HTML（建议保存判断题、选择题、填空题等全部题型）。</span></li>
          <li><span class="step-num">2</span><span>把导出的 HTML 文件放入网站资料目录，或直接发回给我；现有解析脚本会继续整理题目、答案与解析。</span></li>
          <li><span class="step-num">3</span><span>导入后，组成原理会自动获得与另外三科相同的科目切换、即时判题、筛选和本地进度功能。</span></li>
        </ol>
        <div class="empty-actions">
          <a class="primary-button" href="https://pintia.cn/problem-sets/2133740756830855168/exam/problems/type/1" target="_blank" rel="noreferrer">打开原始题库</a>
          <button class="ghost-button" type="button" data-action="copy-import">复制导出说明</button>
        </div>
      </section>`;
  }

  function render() {
    const subject = currentSubject();
    const questions = currentQuestions();
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.style.setProperty("--accent", subject.accent);
    document.documentElement.style.setProperty("--accent-soft", subject.accentSoft);
    document.title = `${subject.name} · 四科复习舱`;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.setAttribute("content", state.theme === "dark" ? "#0f171b" : subject.accentSoft);

    let content = "";
    if (subject.available) {
      const filtered = filterQuestions();
      content = `
        ${dashboardMarkup(questions)}
        <section class="workspace" id="questionArea" aria-label="练习区">
          ${filtersMarkup(questions)}
          <div id="questionsRegion">${questionRegionMarkup(filtered, questions)}</div>
        </section>`;
    } else {
      content = unavailableMarkup(subject);
    }

    root.innerHTML = `
      ${topbarMarkup()}
      <main class="page">
        ${heroMarkup(subject)}
        ${content}
        <details class="notes">
          <summary>资料来源与校订说明</summary>
          <ul>${DATA.meta.sourceNotes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>
        </details>
        <footer class="footer">四科复习舱 · 资料版本 ${escapeHtml(DATA.meta.version)} · 所有作答只保存在当前浏览器</footer>
      </main>`;
    restorePendingFocus();
  }

  function renderQuestionRegionOnly() {
    const region = document.getElementById("questionsRegion");
    if (!region) return;
    const questions = currentQuestions();
    region.innerHTML = questionRegionMarkup(filterQuestions(), questions);
    updateStatsDom(questions);
    restorePendingFocus();
  }

  function updateStatsDom(questions) {
    const stats = statsFor(questions);
    const accuracy = stats.accuracy === null ? "—" : `${stats.accuracy}%`;
    const ring = document.getElementById("progressRing");
    const value = document.getElementById("progressValue");
    const copy = document.getElementById("progressCopy");
    const bar = document.getElementById("progressBar");
    const attempted = document.getElementById("statAttempted");
    const accuracyEl = document.getElementById("statAccuracy");
    const wrong = document.getElementById("statWrong");
    if (ring) {
      ring.style.setProperty("--p", stats.progress);
      ring.setAttribute("aria-label", `已完成 ${stats.progress}%`);
    }
    if (value) value.textContent = `${stats.progress}%`;
    if (copy) copy.textContent = `已练 ${stats.attempted} / ${stats.total} 题，进度只保存在当前浏览器。`;
    if (bar) bar.style.width = `${stats.progress}%`;
    if (attempted) attempted.textContent = stats.attempted;
    if (accuracyEl) accuracyEl.textContent = accuracy;
    if (wrong) wrong.textContent = stats.wrong;
  }

  function restorePendingFocus() {
    const target = state.pendingFocus;
    state.pendingFocus = null;
    if (!target) return;
    const selector = target.value
      ? `[data-action="${target.action}"][data-id="${target.id}"][data-value="${target.value}"]`
      : `[data-action="${target.action}"][data-id="${target.id}"]`;
    const element = document.querySelector(selector);
    if (element) {
      try {
        element.focus({ preventScroll: true });
      } catch (_) {
        element.focus();
      }
    }
  }

  async function copyText(text, successMessage) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    showToast(successMessage);
  }

  function handleChoice(button) {
    const id = button.dataset.id;
    const value = button.dataset.value;
    rememberPosition(id);
    if (state.answers[id]) {
      if (!state.openPanels[id]) handleToggleReveal(id);
      else announce("答案与解析已经展开。");
      return;
    }
    const question = questionMap.get(id);
    if (!question || !isChoice(question)) return;
    const correct =
      question.answer.correct && typeof question.answer.correct === "string"
        ? value === question.answer.correct
        : null;
    state.answers[id] = { picked: value, correct, at: Date.now() };
    state.openPanels[id] = true;
    state.pendingFocus = { action: "choose", id, value };
    saveState();
    render();
    if (correct === true) announce("回答正确。答案解析已展开。");
    else if (correct === false) announce("回答错误。已显示正确答案与解析。");
    else announce("本题存在争议，已显示说明。");
  }

  function handleToggleReveal(id) {
    const question = questionMap.get(id);
    if (!question) return;
    rememberPosition(id);
    const opening = !state.openPanels[id];
    state.openPanels[id] = opening;
    if (opening && !isChoice(question)) state.opened[id] = true;
    state.pendingFocus = { action: "toggle-reveal", id };
    saveState();
    render();
    announce(opening ? "答案与解析已展开。" : "答案与解析已收起。");
  }

  function handleReset(id) {
    const question = questionMap.get(id);
    if (!question) return;
    rememberPosition(id);
    delete state.answers[id];
    delete state.opened[id];
    delete state.openPanels[id];
    state.pendingFocus = isChoice(question)
      ? { action: "choose", id, value: question.options[0]?.value || "" }
      : { action: "toggle-reveal", id };
    saveState();
    render();
    announce("本题已重置。");
  }

  function handleContinueFirst() {
    const next = firstUnanswered(currentQuestions());
    if (!next) return;
    jumpToQuestion(next.id);
  }

  function handleJumpLast() {
    const id = state.lastPositions[state.subjectId];
    if (!id || questionPosition(currentQuestions(), id) === null) return;
    jumpToQuestion(id);
  }

  function handleShowWrong() {
    const questions = currentQuestions();
    if (!statsFor(questions).wrong) {
      announce("本科目前没有错题。");
      return;
    }
    state.chapter = "all";
    state.kind = "all";
    state.status = "wrong";
    state.search = "";
    state.limit = 24;
    suppressScrollTrackingFor(900);
    render();
    window.requestAnimationFrame(() => {
      document.getElementById("questionArea")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    announce("已切换为只看错题。");
  }

  function handleRestartSubject() {
    const subject = currentSubject();
    const questions = currentQuestions();
    if (
      !window.confirm(
        `将清空本浏览器中“${subject.name}”的作答记录，并从第一题重新开始。其他科目不受影响，确定继续吗？`,
      )
    ) {
      return;
    }
    for (const question of questions) {
      delete state.answers[question.id];
      delete state.opened[question.id];
      delete state.openPanels[question.id];
    }
    delete state.lastPositions[subject.id];
    state.chapter = "all";
    state.kind = "all";
    state.status = "all";
    state.search = "";
    state.limit = 24;
    saveState();
    if (questions[0]) jumpToQuestion(questions[0].id);
    announce(`已重置“${subject.name}”，从第一题重新开始。`);
  }

  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "subject") {
      selectSubject(button.dataset.id);
    } else if (action === "theme") {
      state.theme = state.theme === "dark" ? "light" : "dark";
      saveState();
      render();
      announce(state.theme === "dark" ? "已切换到深色主题。" : "已切换到浅色主题。");
    } else if (action === "choose") {
      handleChoice(button);
    } else if (action === "toggle-reveal") {
      handleToggleReveal(button.dataset.id);
    } else if (action === "reset-question") {
      handleReset(button.dataset.id);
    } else if (action === "continue-first") {
      handleContinueFirst();
    } else if (action === "jump-last") {
      handleJumpLast();
    } else if (action === "show-wrong") {
      handleShowWrong();
    } else if (action === "restart-subject") {
      handleRestartSubject();
    } else if (action === "toggle-resource") {
      const id = button.dataset.id;
      state.resources[id] = !state.resources[id];
      state.pendingFocus = { action: "toggle-resource", id };
      render();
    } else if (action === "load-more") {
      state.limit += 24;
      renderQuestionRegionOnly();
    } else if (action === "clear-filters") {
      state.chapter = "all";
      state.kind = "all";
      state.status = "all";
      state.search = "";
      state.limit = 24;
      render();
    } else if (action === "clear-search") {
      state.search = "";
      state.limit = 24;
      render();
      const input = document.getElementById("searchInput");
      if (input) input.focus();
    } else if (action === "copy") {
      const shell = button.closest(".code-shell");
      const code = shell ? shell.querySelector("code") : null;
      if (code) copyText(code.textContent, "代码已复制");
    } else if (action === "copy-import") {
      copyText(
        "请在已登录的 Edge 中打开 Pintia 计算机组成原理题库，把各题型页面另存为 HTML；需要包含题目正文、题型和分值。保存后放进网站资料目录或发回给整理者导入。",
        "导出说明已复制",
      );
    }
  });

  root.addEventListener("change", (event) => {
    const control = event.target.closest("select[data-kind]");
    if (!control) return;
    if (control.dataset.kind === "chapter") state.chapter = control.value;
    if (control.dataset.kind === "type") state.kind = control.value;
    if (control.dataset.kind === "status") state.status = control.value;
    state.limit = 24;
    render();
  });

  root.addEventListener("input", (event) => {
    if (event.target.id !== "searchInput") return;
    state.search = event.target.value;
    state.limit = 24;
    const clear = document.getElementById("searchClear");
    if (clear) clear.hidden = !state.search;
    renderQuestionRegionOnly();
  });

  function captureVisiblePosition() {
    if (!state.scrollTrackingEnabled || state.suppressScrollTracking || window.scrollY < 24) return;
    const cards = [...document.querySelectorAll(".question-card")];
    if (!cards.length) return;
    const anchor = window.innerWidth <= 640 ? 82 : 166;
    let visible = null;
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (rect.top > window.innerHeight - 90) break;
      if (rect.bottom > anchor) {
        visible = card;
        break;
      }
    }
    if (!visible) return;
    const id = visible.dataset.question;
    if (!id || state.lastPositions[state.subjectId] === id) return;
    state.lastPositions[state.subjectId] = id;
    saveState();
  }

  for (const eventName of ["wheel", "touchmove", "pointerdown"]) {
    window.addEventListener(
      eventName,
      () => {
        state.scrollTrackingEnabled = true;
      },
      { passive: true },
    );
  }
  window.addEventListener("keydown", (event) => {
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) {
      state.scrollTrackingEnabled = true;
    }
  });
  window.addEventListener(
    "scroll",
    () => {
      if (!state.scrollTrackingEnabled || state.suppressScrollTracking) return;
      window.clearTimeout(scrollTrackTimer);
      scrollTrackTimer = window.setTimeout(captureVisiblePosition, 140);
    },
    { passive: true },
  );

  window.addEventListener("hashchange", () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (validSubject(id) && id !== state.subjectId) selectSubject(id);
  });

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  subjectHash(state.subjectId);
  render();
  centerActiveSubjectTab(false);
})();
