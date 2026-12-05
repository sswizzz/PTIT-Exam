(() => {
  "use strict";

  const STORAGE_KEY = "study_exam_app_v1";

  const ICONS = {
    moon: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
    sun: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
    bookmark: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
    bookmarkFilled: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
    check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`,
    x: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    chevronLeft: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>`,
    chevronRight: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`,
  };

  const data = window.EXAM_DATA;
  if (!data || !Array.isArray(data.banks) || data.banks.length === 0) {
    document.getElementById("topbarSummary").textContent =
      "Không tìm thấy dữ liệu câu hỏi (web/data/questions.js).";
    return;
  }

  // ---------------------------------------------------------------------------
  // State & Persistence
  // ---------------------------------------------------------------------------
  const defaultStore = () => ({
    theme: "light",
    selectedBankId: data.banks[0].id,
    // Per-question records:
    // attempts[qId] = { selected: "A", isCorrect: true|false|null }
    attempts: {},
    // wrongIds[qId] = true (stays in mistakes until answered right in practice/review or cleared)
    wrongIds: {},
    // starred[qId] = true
    starred: {},
    // userKeys[qId] = "A".."E" (personal answer key for questions lacking official PDF key)
    userKeys: {},
    // essay[qId] = { status: "todo"|"review"|"mastered", note: "..." }
    essay: {},
    // mockSeenIds[qId] = true (questions answered in submitted mock exams)
    mockSeenIds: {},
  });

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultStore();
      const parsed = JSON.parse(raw);
      return {
        ...defaultStore(),
        ...parsed,
        mockSeenIds: parsed.mockSeenIds || {},
      };
    } catch {
      return defaultStore();
    }
  }

  let store = loadStore();
  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage quota errors
    }
  }

  // Runtime UI state
  let currentMode = "practice"; // "practice" | "mock" | "review"
  let currentSection = "ALL";
  let searchQuery = "";
  let reviewSubFilter = "all"; // "all" | "wrong" | "starred"
  let essayStatusFilter = "all";
  let shuffleQuestions = false;
  let shuffleOptions = false;
  let shuffledOrderMap = new Map(); // bankId -> [qIds]
  let optionOrderCache = new Map(); // qId -> ["B","A","D","C"]
  let currentIndex = 0;

  // Mock exam runtime state
  let mockSession = null; // { questions, answers: {qId: key}, optionOrders: {qId: [keys]}, remainingSec, timerId, submitted, startedAt, durationSec, filter: "all" }

  // ---------------------------------------------------------------------------
  // DOM Elements
  // ---------------------------------------------------------------------------
  const el = {
    topbarSummary: document.getElementById("topbarSummary"),
    themeToggle: document.getElementById("themeToggle"),
    sidebar: document.getElementById("sidebar"),
    sidebarToggle: document.getElementById("sidebarToggle"),
    rightSidebar: document.getElementById("rightSidebar"),
    rightSidebarToggle: document.getElementById("rightSidebarToggle"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    bankSelect: document.getElementById("bankSelect"),
    bankProgressText: document.getElementById("bankProgressText"),
    bankProgressFill: document.getElementById("bankProgressFill"),
    mcqControls: document.getElementById("mcqControls"),
    modeTabs: document.getElementById("modeTabs"),
    sectionFilterWrap: document.getElementById("sectionFilterWrap"),
    sectionFilter: document.getElementById("sectionFilter"),
    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    sidebarFooter: document.getElementById("sidebarFooter"),
    statDone: document.getElementById("statDone"),
    statDoneLabel: document.getElementById("statDoneLabel"),
    statCorrect: document.getElementById("statCorrect"),
    statCorrectLabel: document.getElementById("statCorrectLabel"),
    statWrong: document.getElementById("statWrong"),
    statWrongLabel: document.getElementById("statWrongLabel"),
    statStarred: document.getElementById("statStarred"),
    statStarredLabel: document.getElementById("statStarredLabel"),
    navigatorSection: document.getElementById("navigatorSection"),
    navCount: document.getElementById("navCount"),
    questionGrid: document.getElementById("questionGrid"),
    resetProgressBtn: document.getElementById("resetProgressBtn"),

    practiceView: document.getElementById("practiceView"),
    shuffleQToggle: document.getElementById("shuffleQToggle"),
    shuffleOptToggle: document.getElementById("shuffleOptToggle"),
    reviewSubFilter: document.getElementById("reviewSubFilter"),
    practiceStats: document.getElementById("practiceStats"),
    practiceEmpty: document.getElementById("practiceEmpty"),
    practiceEmptyDesc: document.getElementById("practiceEmptyDesc"),
    questionCard: document.getElementById("questionCard"),
    qBadgeNumber: document.getElementById("qBadgeNumber"),
    qBadgeSection: document.getElementById("qBadgeSection"),
    qBadgeAnswerState: document.getElementById("qBadgeAnswerState"),
    qPosition: document.getElementById("qPosition"),
    bookmarkBtn: document.getElementById("bookmarkBtn"),
    qSubsection: document.getElementById("qSubsection"),
    qText: document.getElementById("qText"),
    qImages: document.getElementById("qImages"),
    optionsList: document.getElementById("optionsList"),
    noAnswerBox: document.getElementById("noAnswerBox"),
    userKeyPicker: document.getElementById("userKeyPicker"),
    explanationBox: document.getElementById("explanationBox"),
    explanationText: document.getElementById("explanationText"),
    prevBtn: document.getElementById("prevBtn"),
    nextBtn: document.getElementById("nextBtn"),

    mockView: document.getElementById("mockView"),
    mockSetup: document.getElementById("mockSetup"),
    mockSetupSubtitle: document.getElementById("mockSetupSubtitle"),
    mockCount: document.getElementById("mockCount"),
    mockTimer: document.getElementById("mockTimer"),
    mockShuffleQ: document.getElementById("mockShuffleQ"),
    mockShuffleOpt: document.getElementById("mockShuffleOpt"),
    mockOnlyWithKey: document.getElementById("mockOnlyWithKey"),
    mockExcludeSeen: document.getElementById("mockExcludeSeen"),
    mockInstantFeedback: document.getElementById("mockInstantFeedback"),
    mockPoolWarn: document.getElementById("mockPoolWarn"),
    resetMockSeenBtn: document.getElementById("resetMockSeenBtn"),
    startMockBtn: document.getElementById("startMockBtn"),
    mockRunning: document.getElementById("mockRunning"),
    mockAnsweredCount: document.getElementById("mockAnsweredCount"),
    mockTotalCount: document.getElementById("mockTotalCount"),
    mockTimerDisplay: document.getElementById("mockTimerDisplay"),
    submitMockBtn: document.getElementById("submitMockBtn"),
    mockQuestionHost: document.getElementById("mockQuestionHost"),
    mockResult: document.getElementById("mockResult"),
    mockScoreText: document.getElementById("mockScoreText"),
    mockPercentText: document.getElementById("mockPercentText"),
    mockResultDetail: document.getElementById("mockResultDetail"),
    retakeMockBtn: document.getElementById("retakeMockBtn"),
    redoSameMockBtn: document.getElementById("redoSameMockBtn"),
    redoWrongMockBtn: document.getElementById("redoWrongMockBtn"),
    backToPracticeBtn: document.getElementById("backToPracticeBtn"),
    mockReviewList: document.getElementById("mockReviewList"),

    essayView: document.getElementById("essayView"),
    essayStatusFilter: document.getElementById("essayStatusFilter"),
    essayStats: document.getElementById("essayStats"),
    essayList: document.getElementById("essayList"),

    lightbox: document.getElementById("lightbox"),
    lightboxImg: document.getElementById("lightboxImg"),
    lightboxClose: document.getElementById("lightboxClose"),
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function getCurrentBank() {
    return data.banks.find((b) => b.id === store.selectedBankId) || data.banks[0];
  }

  function getEffectiveAnswer(q) {
    if (q.answer) return { key: q.answer, source: "official" };
    if (store.userKeys[q.id]) return { key: store.userKeys[q.id], source: "user" };
    return { key: null, source: null };
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function getFilteredQuestions(bank) {
    let list = bank.questions.slice();
    if (currentSection !== "ALL") {
      list = list.filter((q) => q.section === currentSection);
    }
    const qLower = searchQuery.trim().toLowerCase();
    if (qLower) {
      list = list.filter((q) => {
        if (q.question.toLowerCase().includes(qLower)) return true;
        if (q.number.toLowerCase().includes(qLower)) return true;
        if (q.options) {
          for (const val of Object.values(q.options)) {
            if (val.toLowerCase().includes(qLower)) return true;
          }
        }
        return false;
      });
    }
    if (bank.type === "mcq" && currentMode === "review") {
      list = list.filter((q) => {
        const isWrong = !!store.wrongIds[q.id];
        const isStar = !!store.starred[q.id];
        if (reviewSubFilter === "wrong") return isWrong;
        if (reviewSubFilter === "starred") return isStar;
        return isWrong || isStar;
      });
    }
    if (bank.type === "essay" && essayStatusFilter !== "all") {
      list = list.filter((q) => {
        const st = (store.essay[q.id] && store.essay[q.id].status) || "todo";
        return st === essayStatusFilter;
      });
    }
    if (bank.type === "mcq" && currentMode !== "mock" && shuffleQuestions) {
      let order = shuffledOrderMap.get(bank.id);
      if (!order) {
        order = shuffleArray(bank.questions.map((q) => q.id));
        shuffledOrderMap.set(bank.id, order);
      }
      const rank = new Map(order.map((id, idx) => [id, idx]));
      list.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    }
    return list;
  }

  function getOptionOrder(q, useShuffle, customCache = null) {
    const keys = Object.keys(q.options || {});
    if (!useShuffle) return keys;
    const cache = customCache || optionOrderCache;
    if (!cache.has(q.id)) {
      cache.set(q.id, shuffleArray(keys));
    }
    return cache.get(q.id);
  }

  // ---------------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------------
  function applyTheme() {
    const isDark = store.theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    el.themeToggle.innerHTML = isDark
      ? `${ICONS.sun}<span>Sáng</span>`
      : `${ICONS.moon}<span>Tối</span>`;
  }

  el.themeToggle.addEventListener("click", () => {
    store.theme = store.theme === "dark" ? "light" : "dark";
    saveStore();
    applyTheme();
  });

  // ---------------------------------------------------------------------------
  // Responsive Sidebars (Left & Right Drawers)
  // ---------------------------------------------------------------------------
  function closeSidebar() {
    el.sidebar.classList.remove("open");
    el.rightSidebar.classList.remove("open");
    el.sidebarBackdrop.classList.add("hidden");
  }

  el.sidebarToggle.addEventListener("click", () => {
    el.rightSidebar.classList.remove("open");
    const isOpen = el.sidebar.classList.toggle("open");
    el.sidebarBackdrop.classList.toggle("hidden", !isOpen);
  });

  el.rightSidebarToggle.addEventListener("click", () => {
    el.sidebar.classList.remove("open");
    const isOpen = el.rightSidebar.classList.toggle("open");
    el.sidebarBackdrop.classList.toggle("hidden", !isOpen);
  });

  el.sidebarBackdrop.addEventListener("click", closeSidebar);

  // ---------------------------------------------------------------------------
  // Render Sidebar (Banks, Sections, Navigator)
  // ---------------------------------------------------------------------------
  function renderTopbarSummary() {
    const totalMcq = data.banks
      .filter((b) => b.type === "mcq")
      .reduce((s, b) => s + b.questions.length, 0);
    const totalEssay = data.banks
      .filter((b) => b.type === "essay")
      .reduce((s, b) => s + b.questions.length, 0);
    el.topbarSummary.textContent = `${totalMcq} câu trắc nghiệm • ${totalEssay} câu tự luận`;
  }

  function getBankGroup(bank) {
    if (bank.id === "hdh") return "Hệ điều hành";
    if (bank.id.startsWith("mmt_")) return "Mạng máy tính";
    if (bank.id.startsWith("lsd")) return "Lịch sử Đảng";
    return "Khác";
  }

  function renderBankList() {
    el.bankSelect.innerHTML = "";
    const groups = new Map();
    for (const bank of data.banks) {
      const grp = getBankGroup(bank);
      if (!groups.has(grp)) groups.set(grp, []);
      groups.get(grp).push(bank);
    }

    for (const [grpLabel, banks] of groups.entries()) {
      const og = document.createElement("optgroup");
      og.label = grpLabel;
      for (const bank of banks) {
        const opt = document.createElement("option");
        opt.value = bank.id;
        opt.textContent = `${bank.title} (${bank.questions.length} câu)`;
        og.appendChild(opt);
      }
      el.bankSelect.appendChild(og);
    }
    el.bankSelect.value = store.selectedBankId;

    const activeBank = getCurrentBank();
    let doneCount = 0;
    let progressLabel = "";
    if (activeBank.type === "mcq") {
      doneCount = activeBank.questions.filter((q) => !!store.attempts[q.id]).length;
      const correctCount = activeBank.questions.filter(
        (q) => store.attempts[q.id] && store.attempts[q.id].isCorrect === true
      ).length;
      const wrongCount = activeBank.questions.filter((q) => !!store.wrongIds[q.id]).length;
      const starredCount = activeBank.questions.filter((q) => !!store.starred[q.id]).length;

      progressLabel = activeBank.hasOfficialAnswers
        ? `Đã làm ${doneCount}/${activeBank.questions.length} · Đúng ${correctCount}`
        : `Đã chọn ${doneCount}/${activeBank.questions.length}`;

      el.statDoneLabel.textContent = "Đã làm";
      el.statDone.textContent = `${doneCount}/${activeBank.questions.length}`;
      el.statCorrectLabel.textContent = "Đúng";
      el.statCorrect.textContent = String(correctCount);
      el.statWrongLabel.textContent = "Cần ôn";
      el.statWrong.textContent = String(wrongCount);
      el.statStarredLabel.textContent = "Đã lưu";
      el.statStarred.textContent = String(starredCount);
    } else {
      doneCount = activeBank.questions.filter(
        (q) => store.essay[q.id] && store.essay[q.id].status === "mastered"
      ).length;
      const reviewCount = activeBank.questions.filter(
        (q) => store.essay[q.id] && store.essay[q.id].status === "review"
      ).length;
      const todoCount = activeBank.questions.length - doneCount - reviewCount;
      const notedCount = activeBank.questions.filter(
        (q) => store.essay[q.id] && (store.essay[q.id].note || "").trim()
      ).length;

      progressLabel = `Đã thuộc ${doneCount}/${activeBank.questions.length}`;
      el.statDoneLabel.textContent = "Chưa ôn";
      el.statDone.textContent = String(todoCount);
      el.statCorrectLabel.textContent = "Đã thuộc";
      el.statCorrect.textContent = String(doneCount);
      el.statWrongLabel.textContent = "Xem lại";
      el.statWrong.textContent = String(reviewCount);
      el.statStarredLabel.textContent = "Có ghi chú";
      el.statStarred.textContent = String(notedCount);
    }
    const pct =
      activeBank.questions.length > 0
        ? Math.round((doneCount / activeBank.questions.length) * 100)
        : 0;
    el.bankProgressText.textContent = `${progressLabel} (${pct}%)`;
    el.bankProgressFill.style.width = `${pct}%`;
  }

  el.bankSelect.addEventListener("change", () => {
    const nextId = el.bankSelect.value;
    if (nextId === store.selectedBankId) return;
    if (mockSession && !mockSession.submitted && mockSession.timerId) {
      if (!confirm("Bạn đang trong bài thi thử. Đổi bộ đề sẽ hủy bài thi hiện tại?")) {
        el.bankSelect.value = store.selectedBankId;
        return;
      }
      clearInterval(mockSession.timerId);
      mockSession = null;
    }
    store.selectedBankId = nextId;
    saveStore();
    currentSection = "ALL";
    currentIndex = 0;
    const bank = getCurrentBank();
    if (bank.type === "mcq" && currentMode !== "practice" && currentMode !== "mock" && currentMode !== "review") {
      currentMode = "practice";
    }
    renderAll();
    closeSidebar();
  });

  function renderSectionFilter(bank) {
    const hasMultiple = bank.sections.length > 1;
    el.sectionFilterWrap.classList.toggle("hidden", !hasMultiple);
    if (!hasMultiple) {
      currentSection = "ALL";
      return;
    }
    el.sectionFilter.innerHTML = "";
    const optAll = document.createElement("option");
    optAll.value = "ALL";
    optAll.textContent = `Tất cả chương/phần (${bank.questions.length} câu)`;
    el.sectionFilter.appendChild(optAll);

    for (const sec of bank.sections) {
      const count = bank.questions.filter((q) => q.section === sec).length;
      const opt = document.createElement("option");
      opt.value = sec;
      opt.textContent = `${sec} (${count})`;
      el.sectionFilter.appendChild(opt);
    }
    el.sectionFilter.value = currentSection;
  }

  function renderModeTabs(bank) {
    const isMcq = bank.type === "mcq";
    el.mcqControls.classList.toggle("hidden", !isMcq);
    el.rightSidebar.classList.toggle("hidden", !isMcq);
    el.rightSidebarToggle.classList.toggle("hidden", !isMcq);
    el.resetProgressBtn.classList.toggle("hidden", !isMcq);

    for (const btn of el.modeTabs.querySelectorAll(".mode-tab")) {
      btn.classList.toggle("active", btn.dataset.mode === currentMode);
    }
  }

  function renderQuestionGrid(list) {
    el.navCount.textContent = list.length;
    el.questionGrid.innerHTML = "";

    const isRunningMock = currentMode === "mock" && mockSession && !mockSession.submitted;
    const displayList = isRunningMock ? mockSession.questions : list;
    el.navCount.textContent = displayList.length;

    displayList.forEach((q, idx) => {
      const btn = document.createElement("button");
      btn.className = "q-nav-btn";
      btn.textContent = String(idx + 1);
      btn.title = q.number;

      if (isRunningMock) {
        const chosen = mockSession.answers[q.id];
        if (chosen) {
          if (mockSession.instantFeedback) {
            const eff = getEffectiveAnswer(q);
            if (eff.key) {
              btn.classList.add(chosen === eff.key ? "correct" : "wrong");
            } else {
              btn.classList.add("answered");
            }
          } else {
            btn.classList.add("answered");
          }
        }
        if (idx === mockSession.currentIdx) btn.classList.add("current");
        btn.addEventListener("click", () => {
          mockSession.currentIdx = idx;
          renderMockRunningQuestion();
          renderQuestionGrid(list);
          closeSidebar();
        });
      } else {
        const att = store.attempts[q.id];
        if (att) {
          if (att.isCorrect === true) btn.classList.add("correct");
          else if (att.isCorrect === false) btn.classList.add("wrong");
          else btn.classList.add("answered");
        }
        if (store.starred[q.id]) btn.classList.add("starred");
        if (idx === currentIndex) btn.classList.add("current");
        btn.addEventListener("click", () => {
          currentIndex = idx;
          renderPracticeView();
          closeSidebar();
        });
      }
      el.questionGrid.appendChild(btn);
    });
  }

  // ---------------------------------------------------------------------------
  // Practice & Review View
  // ---------------------------------------------------------------------------
  function renderPracticeView() {
    const bank = getCurrentBank();
    const list = getFilteredQuestions(bank);

    el.reviewSubFilter.classList.toggle("hidden", currentMode !== "review");
    el.shuffleQToggle.checked = shuffleQuestions;
    el.shuffleOptToggle.checked = shuffleOptions;

    // Stats summary
    const done = list.filter((q) => !!store.attempts[q.id]).length;
    const correct = list.filter(
      (q) => store.attempts[q.id] && store.attempts[q.id].isCorrect === true
    ).length;
    const wrong = list.filter(
      (q) => store.attempts[q.id] && store.attempts[q.id].isCorrect === false
    ).length;
    el.practiceStats.textContent = `Đã làm ${done}/${list.length} • Đúng ${correct} • Sai ${wrong}`;

    if (list.length === 0) {
      el.questionCard.classList.add("hidden");
      el.practiceEmpty.classList.remove("hidden");
      el.practiceEmptyDesc.textContent =
        currentMode === "review"
          ? "Chưa có câu nào bị làm sai hoặc được gắn sao trong bộ lọc hiện tại."
          : "Thử đổi bộ lọc chương/phần hoặc xóa từ khóa tìm kiếm.";
      renderQuestionGrid([]);
      return;
    }

    el.practiceEmpty.classList.add("hidden");
    el.questionCard.classList.remove("hidden");

    if (currentIndex >= list.length) currentIndex = list.length - 1;
    if (currentIndex < 0) currentIndex = 0;

    const q = list[currentIndex];
    const effAns = getEffectiveAnswer(q);
    const attempt = store.attempts[q.id];

    el.qBadgeNumber.textContent = q.number;
    el.qBadgeSection.textContent = q.section;
    el.qBadgeSection.title = q.section;
    el.qPosition.textContent = `${currentIndex + 1} / ${list.length}`;

    // Answer source badge
    if (!effAns.key) {
      el.qBadgeAnswerState.textContent = "Chưa có đáp án gốc";
      el.qBadgeAnswerState.className = "tag tag-warn";
    } else if (effAns.source === "user") {
      el.qBadgeAnswerState.textContent = `Đáp án tự lưu: ${effAns.key}`;
      el.qBadgeAnswerState.className = "tag tag-userkey";
    } else {
      el.qBadgeAnswerState.className = "tag hidden";
    }

    // Bookmark
    const isStarred = !!store.starred[q.id];
    el.bookmarkBtn.innerHTML = isStarred ? ICONS.bookmarkFilled : ICONS.bookmark;
    el.bookmarkBtn.classList.toggle("active", isStarred);

    // Subsection & Text
    if (q.subsection) {
      el.qSubsection.textContent = q.subsection;
      el.qSubsection.classList.remove("hidden");
    } else {
      el.qSubsection.classList.add("hidden");
    }
    el.qText.textContent = q.question;

    // Images
    el.qImages.innerHTML = "";
    if (q.images && q.images.length > 0) {
      el.qImages.classList.remove("hidden");
      for (const src of q.images) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = `Hình minh họa ${q.number}`;
        img.loading = "lazy";
        img.addEventListener("click", () => openLightbox(src));
        el.qImages.appendChild(img);
      }
    } else {
      el.qImages.classList.add("hidden");
    }

    // Options
    const optOrder = getOptionOrder(q, shuffleOptions);
    const labels = ["A", "B", "C", "D", "E", "F"];
    el.optionsList.innerHTML = "";
    optOrder.forEach((origKey, dispIdx) => {
      const btn = document.createElement("button");
      btn.className = "option-btn";
      btn.dataset.origKey = origKey;

      const dispLabel = shuffleOptions ? labels[dispIdx] || origKey : origKey;
      btn.innerHTML = `
        <span class="option-key">${dispLabel}</span>
        <span class="option-text">${escapeHtml(q.options[origKey] || "")}</span>
      `;

      if (attempt) {
        if (effAns.key) {
          if (origKey === effAns.key) btn.classList.add("correct");
          else if (origKey === attempt.selected) btn.classList.add("wrong");
        } else if (origKey === attempt.selected) {
          btn.classList.add("selected");
        }
      }

      btn.addEventListener("click", () => handlePracticeSelect(q, origKey));
      el.optionsList.appendChild(btn);
    });

    // No-official-answer box (for ĐHTX or ~20 unhighlighted INT1336 or rare HĐH)
    if (!q.answer) {
      el.noAnswerBox.classList.remove("hidden");
      el.userKeyPicker.innerHTML = "";
      for (const origKey of Object.keys(q.options || {})) {
        const kb = document.createElement("button");
        kb.className = "mini-key-btn" + (store.userKeys[q.id] === origKey ? " active" : "");
        kb.textContent = origKey;
        kb.title = `Đặt ${origKey} làm đáp án đúng của bạn`;
        kb.addEventListener("click", () => {
          if (store.userKeys[q.id] === origKey) {
            delete store.userKeys[q.id];
          } else {
            store.userKeys[q.id] = origKey;
          }
          // Re-evaluate existing attempt if user already clicked an option
          if (store.attempts[q.id]) {
            const newKey = store.userKeys[q.id] || null;
            store.attempts[q.id].isCorrect = newKey
              ? store.attempts[q.id].selected === newKey
              : null;
            if (store.attempts[q.id].isCorrect === false) store.wrongIds[q.id] = true;
            else delete store.wrongIds[q.id];
          }
          saveStore();
          renderBankList();
          renderPracticeView();
        });
        el.userKeyPicker.appendChild(kb);
      }
    } else {
      el.noAnswerBox.classList.add("hidden");
    }

    // Explanation (reveals Giải thích panel when answered)
    const explTitle = el.explanationBox.querySelector(".explanation-title");
    if (attempt && (q.explanation || q.answerSource === "corrected")) {
      if (q.answerSource === "corrected" && q.originalAnswer) {
        explTitle.textContent = `Giải thích · Đã hiệu đính đáp án PDF (gốc: ${q.originalAnswer} → ${q.answer})`;
      } else {
        explTitle.textContent = "Giải thích";
      }
      el.explanationText.textContent = q.explanation || "";
      el.explanationBox.classList.remove("hidden");
    } else {
      explTitle.textContent = "Giải thích";
      el.explanationBox.classList.add("hidden");
    }

    el.prevBtn.disabled = currentIndex === 0;
    el.nextBtn.disabled = currentIndex >= list.length - 1;

    renderQuestionGrid(list);
  }

  function handlePracticeSelect(q, origKey) {
    const effAns = getEffectiveAnswer(q);
    const isCorrect = effAns.key ? origKey === effAns.key : null;
    store.attempts[q.id] = { selected: origKey, isCorrect };
    if (isCorrect === false) {
      store.wrongIds[q.id] = true;
    } else if (isCorrect === true && currentMode === "practice") {
      // If user got it right in practice, remove from mistakes
      delete store.wrongIds[q.id];
    }
    saveStore();
    renderBankList();
    renderPracticeView();
  }

  el.prevBtn.addEventListener("click", () => {
    if (currentIndex > 0) {
      currentIndex--;
      renderPracticeView();
    }
  });

  el.nextBtn.addEventListener("click", () => {
    const list = getFilteredQuestions(getCurrentBank());
    if (currentIndex < list.length - 1) {
      currentIndex++;
      renderPracticeView();
    }
  });

  el.bookmarkBtn.addEventListener("click", () => {
    const list = getFilteredQuestions(getCurrentBank());
    const q = list[currentIndex];
    if (!q) return;
    if (store.starred[q.id]) delete store.starred[q.id];
    else store.starred[q.id] = true;
    saveStore();
    renderBankList();
    renderPracticeView();
  });

  el.shuffleQToggle.addEventListener("change", () => {
    shuffleQuestions = el.shuffleQToggle.checked;
    if (shuffleQuestions) {
      shuffledOrderMap.delete(getCurrentBank().id);
    }
    currentIndex = 0;
    renderPracticeView();
  });

  el.shuffleOptToggle.addEventListener("change", () => {
    shuffleOptions = el.shuffleOptToggle.checked;
    optionOrderCache.clear();
    renderPracticeView();
  });

  el.reviewSubFilter.addEventListener("change", () => {
    reviewSubFilter = el.reviewSubFilter.value;
    currentIndex = 0;
    renderPracticeView();
  });

  // ---------------------------------------------------------------------------
  // Mock Exam View
  // ---------------------------------------------------------------------------
  function renderMockView() {
    const bank = getCurrentBank();
    if (mockSession && mockSession.bankId === bank.id) {
      if (mockSession.submitted) {
        el.mockSetup.classList.add("hidden");
        el.mockRunning.classList.add("hidden");
        el.mockResult.classList.remove("hidden");
        renderMockResult();
      } else {
        el.mockSetup.classList.add("hidden");
        el.mockRunning.classList.remove("hidden");
        el.mockResult.classList.add("hidden");
        renderMockRunningQuestion();
      }
      return;
    }

    el.mockSetup.classList.remove("hidden");
    el.mockRunning.classList.add("hidden");
    el.mockResult.classList.add("hidden");

    const pool = getFilteredQuestions(bank);
    const withKeyCount = pool.filter((q) => !!getEffectiveAnswer(q).key).length;

    if (withKeyCount === 0) {
      el.mockOnlyWithKey.checked = false;
      el.mockOnlyWithKey.disabled = true;
      el.mockPoolWarn.textContent =
        "Bộ đề/phạm vi này chưa có đáp án gốc (và bạn chưa tự lưu đáp án nào). Bạn vẫn có thể thi thử để luyện tập tốc độ, nhưng điểm tự động sẽ chưa chấm được.";
      el.mockPoolWarn.classList.remove("hidden");
    } else {
      el.mockOnlyWithKey.disabled = false;
      if (withKeyCount < pool.length) {
        el.mockPoolWarn.textContent = `Có ${pool.length - withKeyCount} câu chưa có đáp án. Chọn "Chỉ lấy câu đã có đáp án" để chấm điểm chính xác.`;
        el.mockPoolWarn.classList.remove("hidden");
      } else {
        el.mockPoolWarn.classList.add("hidden");
      }
    }

    const effectivePool = el.mockOnlyWithKey.checked
      ? pool.filter((q) => !!getEffectiveAnswer(q).key)
      : pool;
    const seenCount = effectivePool.filter((q) => !!store.mockSeenIds[q.id]).length;
    const unseenCount = effectivePool.length - seenCount;
    el.mockSetupSubtitle.textContent = `Bộ đề: ${bank.title} • Phạm vi hiện tại có ${pool.length} câu (${withKeyCount} câu có đáp án) • Chưa thi: ${unseenCount} • Đã thi: ${seenCount}.`;
    el.resetMockSeenBtn.classList.toggle("hidden", seenCount === 0);
    el.resetMockSeenBtn.textContent = `Đặt lại câu đã thi (${seenCount})`;

    renderQuestionGrid(pool);
  }

  el.mockOnlyWithKey.addEventListener("change", () => renderMockView());

  el.resetMockSeenBtn.addEventListener("click", () => {
    const bank = getCurrentBank();
    const pool = getFilteredQuestions(bank);
    const seenInScope = pool.filter((q) => !!store.mockSeenIds[q.id]);
    if (seenInScope.length === 0) return;
    if (!confirm(`Đặt lại lịch sử ${seenInScope.length} câu đã thi trong phạm vi hiện tại để có thể bốc lại?`)) {
      return;
    }
    for (const q of pool) {
      delete store.mockSeenIds[q.id];
    }
    saveStore();
    renderMockView();
  });

  el.startMockBtn.addEventListener("click", () => {
    const bank = getCurrentBank();
    let pool = getFilteredQuestions(bank);
    if (el.mockOnlyWithKey.checked) {
      pool = pool.filter((q) => !!getEffectiveAnswer(q).key);
    }
    if (pool.length === 0) {
      alert("Không có câu hỏi nào trong phạm vi đã chọn.");
      return;
    }

    const countVal = el.mockCount.value;
    if (countVal !== "all" && el.mockExcludeSeen.checked) {
      const unseen = pool.filter((q) => !store.mockSeenIds[q.id]);
      if (unseen.length === 0) {
        if (
          !confirm(
            `Bạn đã thi hết toàn bộ ${pool.length} câu trong phạm vi này.\nBạn có muốn đặt lại lịch sử câu đã thi để bắt đầu vòng mới không?`
          )
        ) {
          return;
        }
        for (const q of pool) {
          delete store.mockSeenIds[q.id];
        }
        saveStore();
      } else {
        pool = unseen;
      }
    }

    if (el.mockShuffleQ.checked) {
      pool = shuffleArray(pool);
    }
    if (countVal !== "all") {
      pool = pool.slice(0, Math.min(Number(countVal), pool.length));
    }

    const optOrders = {};
    for (const q of pool) {
      const keys = Object.keys(q.options || {});
      optOrders[q.id] = el.mockShuffleOpt.checked ? shuffleArray(keys) : keys;
    }

    const minutes = Number(el.mockTimer.value);
    const durationSec = minutes > 0 ? minutes * 60 : 0;

    launchMockSession(bank, pool, optOrders, {
      durationSec,
      instantFeedback: el.mockInstantFeedback.checked,
      shuffleOpt: el.mockShuffleOpt.checked,
    });
  });

  function launchMockSession(bank, questions, optOrders, opts) {
    if (mockSession && mockSession.timerId) {
      clearInterval(mockSession.timerId);
    }
    const durationSec = opts.durationSec || 0;
    mockSession = {
      bankId: bank.id,
      questions,
      answers: {},
      optionOrders: optOrders,
      currentIdx: 0,
      durationSec,
      remainingSec: durationSec,
      startedAt: Date.now(),
      elapsedSec: 0,
      submitted: false,
      timerId: null,
      resultFilter: "all",
      instantFeedback: !!opts.instantFeedback,
      shuffleOpt: !!opts.shuffleOpt,
    };

    if (durationSec > 0) {
      el.mockTimerDisplay.classList.remove("danger");
      el.mockTimerDisplay.textContent = formatDuration(mockSession.remainingSec);
      mockSession.timerId = setInterval(() => {
        if (!mockSession || mockSession.submitted) return;
        mockSession.remainingSec--;
        el.mockTimerDisplay.textContent = formatDuration(Math.max(0, mockSession.remainingSec));
        if (mockSession.remainingSec <= 60) {
          el.mockTimerDisplay.classList.add("danger");
        }
        if (mockSession.remainingSec <= 0) {
          submitMockExam(true);
        }
      }, 1000);
    } else {
      el.mockTimerDisplay.classList.remove("danger");
      el.mockTimerDisplay.textContent = "Không giới hạn";
    }

    renderMockView();
    window.scrollTo({ top: 0 });
  }

  function getRedoWrongQuestions(session) {
    return session.questions.filter((q) => {
      const key = getEffectiveAnswer(q).key;
      return key && session.answers[q.id] !== key;
    });
  }

  function renderMockRunningQuestion() {
    if (!mockSession) return;
    const qs = mockSession.questions;
    const idx = mockSession.currentIdx;
    const q = qs[idx];
    const answeredCount = Object.keys(mockSession.answers).length;

    el.mockAnsweredCount.textContent = String(answeredCount);
    el.mockTotalCount.textContent = String(qs.length);

    const optOrder = mockSession.optionOrders[q.id];
    const labels = ["A", "B", "C", "D", "E", "F"];
    const selectedKey = mockSession.answers[q.id];
    const eff = getEffectiveAnswer(q);
    const showInstant = !!(mockSession.instantFeedback && selectedKey);

    const imgsHtml =
      q.images && q.images.length
        ? `<div class="q-images">${q.images
            .map((s) => `<img src="${escapeAttr(s)}" alt="Hình minh họa" data-zoom="${escapeAttr(s)}" />`)
            .join("")}</div>`
        : "";

    const optsHtml = optOrder
      .map((origKey, i) => {
        const dispLabel = mockSession.shuffleOpt ? labels[i] || origKey : origKey;
        let cls = "option-btn";
        if (showInstant) {
          if (eff.key) {
            if (origKey === eff.key) cls += " correct";
            else if (origKey === selectedKey) cls += " wrong";
          } else if (origKey === selectedKey) {
            cls += " selected";
          }
        } else if (selectedKey === origKey) {
          cls += " selected";
        }
        return `
          <button class="${cls}" data-orig-key="${escapeAttr(origKey)}" ${showInstant ? "disabled" : ""}>
            <span class="option-key">${dispLabel}</span>
            <span class="option-text">${escapeHtml(q.options[origKey] || "")}</span>
          </button>
        `;
      })
      .join("");

    let explHtml = "";
    if (showInstant && (q.explanation || q.answerSource === "corrected")) {
      const explTitleText =
        q.answerSource === "corrected" && q.originalAnswer
          ? `Giải thích · Đã hiệu đính đáp án PDF (gốc: ${q.originalAnswer} → ${q.answer})`
          : "Giải thích";
      explHtml = `<div class="explanation-box"><div class="explanation-title">${escapeHtml(
        explTitleText
      )}</div><div class="explanation-text">${escapeHtml(q.explanation || "")}</div></div>`;
    }

    el.mockQuestionHost.innerHTML = `
      <article class="question-card">
        <div class="q-header">
          <div class="q-meta">
            <span class="q-num-tag">Câu ${idx + 1} / ${qs.length}</span>
            <span class="meta-sep" aria-hidden="true">/</span>
            <span class="q-section-tag">${escapeHtml(q.number)} · ${escapeHtml(q.section)}</span>
          </div>
        </div>
        <div class="q-text">${escapeHtml(q.question)}</div>
        ${imgsHtml}
        <div class="options-list">${optsHtml}</div>
        ${explHtml}
        <div class="q-footer">
          <button id="mockPrevBtn" class="btn btn-secondary btn-icon-text" ${idx === 0 ? "disabled" : ""}>${ICONS.chevronLeft}<span>Câu trước</span></button>
          <span class="shortcut-hint">Chọn đáp án rồi nhấn Nộp bài khi hoàn tất</span>
          <button id="mockNextBtn" class="btn btn-primary btn-icon-text" ${idx >= qs.length - 1 ? "disabled" : ""}><span>Câu tiếp</span>${ICONS.chevronRight}</button>
        </div>
      </article>
    `;

    el.mockQuestionHost.querySelectorAll("img[data-zoom]").forEach((img) => {
      img.addEventListener("click", () => openLightbox(img.dataset.zoom));
    });
    el.mockQuestionHost.querySelectorAll(".option-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (mockSession.instantFeedback && mockSession.answers[q.id]) return;
        mockSession.answers[q.id] = btn.dataset.origKey;
        renderMockRunningQuestion();
        renderQuestionGrid(qs);
      });
    });
    document.getElementById("mockPrevBtn").addEventListener("click", () => {
      if (mockSession.currentIdx > 0) {
        mockSession.currentIdx--;
        renderMockRunningQuestion();
        renderQuestionGrid(qs);
      }
    });
    document.getElementById("mockNextBtn").addEventListener("click", () => {
      if (mockSession.currentIdx < qs.length - 1) {
        mockSession.currentIdx++;
        renderMockRunningQuestion();
        renderQuestionGrid(qs);
      }
    });

    renderQuestionGrid(qs);
  }

  function submitMockExam(autoSubmitted = false) {
    if (!mockSession || mockSession.submitted) return;
    if (!autoSubmitted) {
      const unanswered = mockSession.questions.length - Object.keys(mockSession.answers).length;
      const msg =
        unanswered > 0
          ? `Còn ${unanswered} câu chưa chọn đáp án. Bạn chắc chắn muốn nộp bài?`
          : "Xác nhận nộp bài thi?";
      if (!confirm(msg)) return;
    }

    if (mockSession.timerId) {
      clearInterval(mockSession.timerId);
      mockSession.timerId = null;
    }
    mockSession.submitted = true;
    mockSession.elapsedSec = Math.round((Date.now() - mockSession.startedAt) / 1000);

    // Record answered questions as seen in mock exams & record wrong answers
    for (const q of mockSession.questions) {
      const chosen = mockSession.answers[q.id];
      if (chosen) {
        store.mockSeenIds[q.id] = true;
      }
      const eff = getEffectiveAnswer(q);
      if (chosen && eff.key) {
        const isCorrect = chosen === eff.key;
        store.attempts[q.id] = { selected: chosen, isCorrect };
        if (!isCorrect) store.wrongIds[q.id] = true;
      }
    }
    saveStore();
    renderBankList();
    renderMockView();
  }

  el.submitMockBtn.addEventListener("click", () => submitMockExam(false));

  function renderMockResult() {
    if (!mockSession) return;
    const qs = mockSession.questions;
    let gradable = 0;
    let correct = 0;
    let wrong = 0;

    for (const q of qs) {
      const chosen = mockSession.answers[q.id];
      const eff = getEffectiveAnswer(q);
      if (eff.key) {
        gradable++;
        if (chosen === eff.key) correct++;
        else if (chosen) wrong++;
      }
    }

    const pct = gradable > 0 ? Math.round((correct / gradable) * 100) : 0;
    el.mockScoreText.textContent = gradable > 0 ? `${correct} / ${gradable}` : `${Object.keys(mockSession.answers).length} / ${qs.length}`;
    el.mockPercentText.textContent = gradable > 0 ? `${pct}%` : "Chưa có key";
    el.mockResultDetail.textContent = `Tổng ${qs.length} câu • Đúng ${correct} • Sai ${wrong} • Bỏ trống ${
      qs.length - Object.keys(mockSession.answers).length
    } • Thời gian làm: ${formatDuration(mockSession.elapsedSec)}`;

    const redoWrongCount = getRedoWrongQuestions(mockSession).length;
    el.redoWrongMockBtn.classList.toggle("hidden", redoWrongCount === 0);
    el.redoWrongMockBtn.textContent = `Làm lại câu sai (${redoWrongCount})`;

    // Filter pills
    document.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.classList.toggle("active", pill.dataset.rfilter === mockSession.resultFilter);
    });

    el.mockReviewList.innerHTML = "";
    qs.forEach((q, idx) => {
      const chosen = mockSession.answers[q.id] || null;
      const eff = getEffectiveAnswer(q);
      const status = !eff.key || !chosen ? "unanswered" : chosen === eff.key ? "correct" : "wrong";

      if (mockSession.resultFilter !== "all" && mockSession.resultFilter !== status) {
        return;
      }

      const card = document.createElement("article");
      card.className = "question-card";

      const badgeHtml =
        status === "correct"
          ? `<span class="tag tag-userkey icon-inline">${ICONS.check}<span>Đúng</span></span>`
          : status === "wrong"
          ? `<span class="tag tag-danger icon-inline">${ICONS.x}<span>Sai</span></span>`
          : !eff.key
          ? `<span class="tag tag-neutral">Chưa có key</span>`
          : `<span class="tag tag-neutral">Chưa trả lời</span>`;

      const optHtml = mockSession.optionOrders[q.id]
        .map((origKey) => {
          let cls = "option-btn";
          if (eff.key) {
            if (origKey === eff.key) cls += " correct";
            else if (origKey === chosen) cls += " wrong";
          } else if (origKey === chosen) {
            cls += " selected";
          }
          return `
            <div class="${cls}" style="cursor:default">
              <span class="option-key">${origKey}</span>
              <span class="option-text">${escapeHtml(q.options[origKey] || "")}</span>
            </div>
          `;
        })
        .join("");

      const imgsHtml =
        q.images && q.images.length
          ? `<div class="q-images">${q.images
              .map((s) => `<img src="${escapeAttr(s)}" alt="Hình" data-zoom="${escapeAttr(s)}" />`)
              .join("")}</div>`
          : "";

      const explTitleText =
        q.answerSource === "corrected" && q.originalAnswer
          ? `Giải thích · Đã hiệu đính đáp án PDF (gốc: ${q.originalAnswer} → ${q.answer})`
          : "Giải thích";
      const explHtml =
        q.explanation || q.answerSource === "corrected"
          ? `<div class="explanation-box"><div class="explanation-title">${escapeHtml(
              explTitleText
            )}</div><div class="explanation-text">${escapeHtml(q.explanation || "")}</div></div>`
          : "";

      card.innerHTML = `
        <div class="q-header">
          <div class="q-meta">
            <span class="q-num-tag">Câu ${idx + 1} (${escapeHtml(q.number)})</span>
            ${badgeHtml}
          </div>
        </div>
        <div class="q-text">${escapeHtml(q.question)}</div>
        ${imgsHtml}
        <div class="options-list">${optHtml}</div>
        ${explHtml}
      `;
      card.querySelectorAll("img[data-zoom]").forEach((img) => {
        img.addEventListener("click", () => openLightbox(img.dataset.zoom));
      });
      el.mockReviewList.appendChild(card);
    });
  }

  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      if (!mockSession) return;
      mockSession.resultFilter = pill.dataset.rfilter;
      renderMockResult();
    });
  });

  el.redoSameMockBtn.addEventListener("click", () => {
    if (!mockSession) return;
    const prev = mockSession;
    launchMockSession(getCurrentBank(), prev.questions.slice(), { ...prev.optionOrders }, {
      durationSec: prev.durationSec,
      instantFeedback: prev.instantFeedback,
      shuffleOpt: prev.shuffleOpt,
    });
  });

  el.redoWrongMockBtn.addEventListener("click", () => {
    if (!mockSession) return;
    const prev = mockSession;
    const qs = getRedoWrongQuestions(prev);
    if (qs.length === 0) {
      alert("Không có câu sai nào để làm lại.");
      return;
    }
    const durationSec =
      prev.durationSec > 0
        ? Math.max(60, Math.ceil((prev.durationSec * qs.length) / prev.questions.length / 60) * 60)
        : 0;
    launchMockSession(getCurrentBank(), qs, { ...prev.optionOrders }, {
      durationSec,
      instantFeedback: prev.instantFeedback,
      shuffleOpt: prev.shuffleOpt,
    });
  });

  el.retakeMockBtn.addEventListener("click", () => {
    mockSession = null;
    renderMockView();
  });

  el.backToPracticeBtn.addEventListener("click", () => {
    mockSession = null;
    currentMode = "practice";
    renderAll();
  });

  // ---------------------------------------------------------------------------
  // Essay View
  // ---------------------------------------------------------------------------
  function renderEssayView() {
    const bank = getCurrentBank();
    const list = getFilteredQuestions(bank);

    const mastered = bank.questions.filter(
      (q) => store.essay[q.id] && store.essay[q.id].status === "mastered"
    ).length;
    const review = bank.questions.filter(
      (q) => store.essay[q.id] && store.essay[q.id].status === "review"
    ).length;
    el.essayStats.textContent = `Hiển thị ${list.length}/${bank.questions.length} • Đã thuộc ${mastered} • Cần ôn lại ${review}`;

    el.essayList.innerHTML = "";
    if (list.length === 0) {
      el.essayList.innerHTML = `
        <div class="empty-card">
          <h3>Không có câu tự luận phù hợp</h3>
          <p>Thử thay đổi bộ lọc trạng thái hoặc từ khóa tìm kiếm.</p>
        </div>
      `;
      return;
    }

    for (const q of list) {
      const rec = store.essay[q.id] || { status: "todo", note: "" };
      const card = document.createElement("article");
      card.className = "essay-card";
      card.innerHTML = `
        <div class="essay-header">
          <div class="q-meta">
            <span class="badge badge-primary">${escapeHtml(q.number)}</span>
            <span class="badge badge-neutral">${escapeHtml(q.section)}</span>
          </div>
          <div class="essay-status-group">
            <button class="status-btn ${rec.status === "todo" ? "active" : ""}" data-status="todo">Chưa ôn</button>
            <button class="status-btn ${rec.status === "review" ? "active" : ""}" data-status="review">Cần xem lại</button>
            <button class="status-btn ${rec.status === "mastered" ? "active" : ""}" data-status="mastered">Đã thuộc</button>
          </div>
        </div>
        <div class="essay-question">${escapeHtml(q.question)}</div>
        <textarea class="essay-note" placeholder="Ghi chú ý chính / dàn ý trả lời của bạn...">${escapeHtml(
          rec.note || ""
        )}</textarea>
      `;

      card.querySelectorAll(".status-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cur = store.essay[q.id] || { status: "todo", note: "" };
          cur.status = btn.dataset.status;
          store.essay[q.id] = cur;
          saveStore();
          renderBankList();
          renderEssayView();
        });
      });

      const ta = card.querySelector(".essay-note");
      ta.addEventListener("input", () => {
        const cur = store.essay[q.id] || { status: "todo", note: "" };
        cur.note = ta.value;
        store.essay[q.id] = cur;
        saveStore();
      });

      el.essayList.appendChild(card);
    }
  }

  el.essayStatusFilter.addEventListener("change", () => {
    essayStatusFilter = el.essayStatusFilter.value;
    renderEssayView();
  });

  // ---------------------------------------------------------------------------
  // Main Orchestrator & Shared Controls
  // ---------------------------------------------------------------------------
  function renderAll() {
    const bank = getCurrentBank();
    renderTopbarSummary();
    renderBankList();
    renderModeTabs(bank);
    renderSectionFilter(bank);

    if (bank.type === "essay") {
      el.practiceView.classList.add("hidden");
      el.mockView.classList.add("hidden");
      el.essayView.classList.remove("hidden");
      renderEssayView();
      return;
    }

    el.essayView.classList.add("hidden");
    if (currentMode === "mock") {
      el.practiceView.classList.add("hidden");
      el.mockView.classList.remove("hidden");
      renderMockView();
    } else {
      el.mockView.classList.add("hidden");
      el.practiceView.classList.remove("hidden");
      renderPracticeView();
    }
  }

  el.modeTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".mode-tab");
    if (!btn) return;
    const nextMode = btn.dataset.mode;
    if (nextMode === currentMode) return;
    if (mockSession && !mockSession.submitted && mockSession.timerId) {
      if (!confirm("Bạn đang làm bài thi thử. Rời khỏi sẽ hủy bài thi hiện tại?")) return;
      clearInterval(mockSession.timerId);
      mockSession = null;
    }
    currentMode = nextMode;
    currentIndex = 0;
    renderAll();
  });

  el.sectionFilter.addEventListener("change", () => {
    currentSection = el.sectionFilter.value;
    currentIndex = 0;
    renderAll();
  });

  el.searchInput.addEventListener("input", () => {
    searchQuery = el.searchInput.value;
    el.clearSearchBtn.classList.toggle("hidden", !searchQuery);
    currentIndex = 0;
    renderAll();
  });

  el.clearSearchBtn.addEventListener("click", () => {
    searchQuery = "";
    el.searchInput.value = "";
    el.clearSearchBtn.classList.add("hidden");
    currentIndex = 0;
    renderAll();
  });

  el.resetProgressBtn.addEventListener("click", () => {
    const bank = getCurrentBank();
    if (!confirm(`Xóa toàn bộ tiến độ làm bài, câu sai và đánh dấu sao của bộ "${bank.title}"?`)) {
      return;
    }
    for (const q of bank.questions) {
      delete store.attempts[q.id];
      delete store.wrongIds[q.id];
      delete store.starred[q.id];
      delete store.mockSeenIds[q.id];
    }
    saveStore();
    currentIndex = 0;
    renderAll();
  });

  // Lightbox
  function openLightbox(src) {
    el.lightboxImg.src = src;
    el.lightbox.classList.remove("hidden");
  }
  function closeLightbox() {
    el.lightbox.classList.add("hidden");
    el.lightboxImg.src = "";
  }
  el.lightboxClose.addEventListener("click", closeLightbox);
  el.lightbox.addEventListener("click", (e) => {
    if (e.target === el.lightbox) closeLightbox();
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (!el.lightbox.classList.contains("hidden")) {
      if (e.key === "Escape") closeLightbox();
      return;
    }
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const bank = getCurrentBank();
    if (bank.type !== "mcq" || currentMode === "mock") return;

    const list = getFilteredQuestions(bank);
    const q = list[currentIndex];
    if (!q) return;

    const keyUpper = e.key.toUpperCase();
    const numMap = { "1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5 };
    const alphaMap = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5 };

    if (keyUpper in alphaMap || e.key in numMap) {
      const idx = keyUpper in alphaMap ? alphaMap[keyUpper] : numMap[e.key];
      const optOrder = getOptionOrder(q, shuffleOptions);
      if (idx < optOrder.length) {
        handlePracticeSelect(q, optOrder[idx]);
      }
    } else if (e.key === "ArrowLeft") {
      if (currentIndex > 0) {
        currentIndex--;
        renderPracticeView();
      }
    } else if (e.key === "ArrowRight") {
      if (currentIndex < list.length - 1) {
        currentIndex++;
        renderPracticeView();
      }
    } else if (keyUpper === "S") {
      el.bookmarkBtn.click();
    }
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/'/g, "&#39;");
  }

  // Boot
  applyTheme();
  renderAll();
})();
