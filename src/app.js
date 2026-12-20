import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import "firebase/compat/firestore";
import Chart from "chart.js/auto";
import { firebaseConfig } from "./config/firebase-config.js";
import { calculateWorkoutMetrics } from "./domain/workout-metrics.js";
import { newestWorkouts, previousSession, workoutDayKey } from "./domain/workout-history.js";
import { setupTabata } from "./tabata.js";
import { buildMissingProfile } from "./domain/profile-fallback.js";
import { showSuccessMessage, showErrorMessage } from "./ui/toast.js";
import { attachSheetSwipeToClose } from "./ui/sheet-gesture.js";
import { createOnboarding } from "./ui/onboarding.js";
import "./ui/onboarding.css";
import "./pwa.css";
import { setupPwa } from "./pwa.js";
  import { createTrainingMode, getDefaultRestDuration } from "./training-mode.js";
  import { createWorkoutStorage } from "./storage/workout-storage.js";
  import { acquireWorkoutLock } from "./workout-lock.js";
import { applyWorkoutRecoveryOperation } from "./domain/workout-recovery.js";

// ============================
      // Firebase Config + Init
      // ============================
      firebase.initializeApp(firebaseConfig);
      const auth = firebase.auth();
      const db = firebase.firestore();
      const workoutStorage = createWorkoutStorage();
      const firestorePersistenceReady = db.enablePersistence({ synchronizeTabs: true })
        .then(() => ({ enabled: true }))
        .catch((error) => {
          console.warn('[firestore] Persistent cache unavailable; using memory cache:', error?.code || error?.name || 'unknown');
          return { enabled: false, error };
        });
      let firestorePersistenceResult = null;
      const getFirestorePersistenceResult = async () => {
        if (!firestorePersistenceResult) {
          let timeoutId;
          firestorePersistenceResult = await Promise.race([
            firestorePersistenceReady,
            new Promise((resolve) => { timeoutId = setTimeout(() => resolve({ enabled: false, timedOut: true }), 1800); }),
          ]);
          clearTimeout(timeoutId);
          if (firestorePersistenceResult.timedOut) {
            firestorePersistenceReady.then((result) => {
              firestorePersistenceResult = result;
              if (!result.enabled && !persistenceWarningShown) {
                persistenceWarningShown = true;
                showErrorMessage('Firebase cache is temporary on this browser. Offline history may be unavailable.');
              }
              if (auth.currentUser?.uid) syncUiForAuthenticatedUser(auth.currentUser);
            });
          }
        }
        return firestorePersistenceResult;
      };

      // Set Firebase compat persistence before any sign-in call so sessions survive
      // browser restarts without manually storing credentials or tokens.
      const authPersistenceReady = auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch((error) => {
       console.error('[auth] Local persistence could not be enabled:', error);
      });
      const appShell = document.querySelector(".app");

      // ============================
      // DOM Elements
      // ============================
      const exerciseLogSheet = document.getElementById("exerciseLogSheet");
      const closeExerciseLogBtn = document.getElementById("closeExerciseLogBtn");
      const accountSheet = document.getElementById("accountSheet");
      const closeAccountSheetBtn = document.getElementById("closeAccountSheetBtn");
      const accountStatusBadge = document.getElementById("accountStatusBadge");
      const accountInfoSection = document.getElementById("accountInfoSection");
      const accountActionsSection = document.getElementById("accountActionsSection");
      const accountLoggedOutSection = document.getElementById("accountLoggedOutSection");
      const accountInfoEmail = document.getElementById("accountInfoEmail");
      const accountNicknameInput = document.getElementById("accountNicknameInput");
      const accountNicknameView = document.getElementById("accountNicknameView");
      const accountEditToggleBtn = document.getElementById("accountEditToggleBtn");
      const accountSaveEditBtn = document.getElementById("accountSaveEditBtn");
      const accountCancelEditBtn = document.getElementById("accountCancelEditBtn");
      const accountResetPasswordBtn = document.getElementById("accountResetPasswordBtn");
      const weightUnitSelect = document.getElementById('weightUnitSelect');
      const defaultPeriodSelect = document.getElementById('defaultPeriodSelect');
      const restDurationSelect = document.getElementById('restDurationSelect');
      const trainingRestDurationSelect = document.getElementById('trainingRestDurationSelect');
      const installAppButton = document.getElementById('installAppButton');

// ============================
// PWA Setup
// ============================
window.addEventListener(
  "gymjournal:install-available",
  () => {
    if (installAppButton) {
      installAppButton.hidden = false;
    }
  }
);

window.addEventListener(
  "gymjournal:installed",
  () => {
    if (installAppButton) {
      installAppButton.hidden = true;
    }
  }
);

if (installAppButton) {
  installAppButton.addEventListener("click", () => {
    window.installGymJournal?.();
  });
}

setupPwa();

      const accountDeleteBtn = document.getElementById("accountDeleteBtn");
      const logoutButton = document.getElementById("menuSignOut");

      const menuButton = document.getElementById("menuButton");
      const closeDrawerBtn = document.getElementById("closeDrawerBtn");
      const drawer = document.getElementById("drawer");
      const overlay = document.getElementById("overlay");
      const menuAccount = document.getElementById("menuAccount");
      const menuTutorial = document.getElementById("menuTutorial");
      const menuTraining = document.getElementById("menuTraining");
      const menuStartWorkout = document.getElementById("menuStartWorkout");
      const menuProgress = document.getElementById("menuProgress");
      const menuSets = document.getElementById("menuSets");
      const menuExerciseLog = document.getElementById("menuExerciseLog");
      const accountPill = document.getElementById("accountPill");
      const userStatusParagraph = document.getElementById("userStatus");

      const tabTraining = document.getElementById("tabTraining");
      const tabProgress = document.getElementById("tabProgress");
      const tabSets = document.getElementById("tabSets");
      const trainingView = document.getElementById("trainingView");
      const progressView = document.getElementById("progressView");
      const setsView = document.getElementById("setsView");

      const loginHintTraining = document.getElementById("loginHintTraining");
      const loginHintProgress = document.getElementById("loginHintProgress");
      const loginHintSets = document.getElementById("loginHintSets");

      const rangeFilterDiv = document.getElementById("rangeFilter");
      const progressRangeFilterDiv = document.getElementById("progressRangeFilter");
      const overallChartCanvas = document.getElementById("overallChart");
      const exercisesListUl = document.getElementById("exercisesList");
      const exerciseSearchInput = document.getElementById("exerciseSearch");
      const sortButton = document.getElementById("sortButton");
      const sortMenu = document.getElementById("sortMenu");

      const progressExerciseSearch = document.getElementById("progressExerciseSearch");
      const progressExerciseList = document.getElementById("progressExerciseList");
      const showProgressChartsButton = document.getElementById("showProgressChartsButton");
      const ivPerDayChartCanvas = document.getElementById("ivPerDayChart");
      const e1rmPerDayChartCanvas = document.getElementById("e1rmPerDayChart");
      const maxWeightPerDayChartCanvas = document.getElementById("maxWeightPerDayChart");
      const volumePerDayChartCanvas = document.getElementById("volumePerDayChart");
      const weightPerDayChartCanvas = document.getElementById("weightPerDayChart");
      const repsPerDayChartCanvas = document.getElementById("repsPerDayChart");

      const setsExerciseSearch = document.getElementById("setsExerciseSearch");
      const setsExerciseList = document.getElementById("setsExerciseList");
      const setsDaySelect = document.getElementById("setsDaySelect");
      const setsPrevDayButton = document.getElementById("setsPrevDayButton");
      const setsNextDayButton = document.getElementById("setsNextDayButton");
      const setsLatestButton = document.getElementById("setsLatestButton");
      const showSetsChartsButton = document.getElementById("showSetsChartsButton");
      const setsSelectedDayLabel = document.getElementById("setsSelectedDayLabel");
      const setsLatestDayLabel = document.getElementById("setsLatestDayLabel");
      const ivPerSetChartCanvas = document.getElementById("ivPerSetChart");
      const e1rmPerSetChartCanvas = document.getElementById("e1rmPerSetChart");
      const maxWeightPerSetChartCanvas = document.getElementById("maxWeightPerSetChart");
      const volumePerSetChartCanvas = document.getElementById("volumePerSetChart");
      const repsPerSetChartCanvas = document.getElementById("repsPerSetChart");

      const fabBar = document.getElementById("fabBar");
      const fabCreate = document.getElementById("fabCreate");
      const fabAddSet = document.getElementById("fabAddSet");
      const fabFinishWorkout = document.getElementById("fabFinishWorkout");
      const startTrainingModeButton = document.getElementById('startTrainingModeButton');
      const trainingModeSheet = document.getElementById('trainingModeSheet');
      const trainingModeExercise = document.getElementById('trainingModeExercise');
      const trainingModeDate = document.getElementById('trainingModeDate');
      const trainingSetList = document.getElementById('trainingSetList');
      const restTimerValue = document.getElementById('restTimerValue');
      const restTimerState = document.getElementById('restTimerState');
      const restTimerAddButton = document.getElementById('restTimerAddButton');
      const restTimerPauseButton = document.getElementById('restTimerPauseButton');
      const addTrainingSetButton = document.getElementById('addTrainingSetButton');
      const finishTrainingButton = document.getElementById('finishTrainingButton');
      const leaveTrainingModeButton = document.getElementById('leaveTrainingModeButton');
      const createModal = document.getElementById("createModal");
      const createModalOverlay = document.getElementById("createModalOverlay");
      const createModalClose = document.getElementById("createModalClose");
      const createCancelButton = document.getElementById("createCancelButton");
      const createSaveButton = document.getElementById("createSaveButton");
      const createExerciseSearch = document.getElementById("createExerciseSearch");
      const createExerciseList = document.getElementById("createExerciseList");
      const createRepetitionsInput = document.getElementById("createRepetitionsInput");
      const createWeightInput = document.getElementById("createWeightInput");
      const createRpeInput = document.getElementById("createRpeInput");
      const createExerciseValidationMessage = document.getElementById("createExerciseValidationMessage");
      const setTypeSelector=document.querySelector('.set-type-selector'), normalSetEditor=document.getElementById('normalSetEditor'), advancedSetEditor=document.getElementById('advancedSetEditor'), advancedSetRows=document.getElementById('advancedSetRows'), addAdvancedSetRowButton=document.getElementById('addAdvancedSetRowButton'), advancedSetHelp=document.getElementById('advancedSetHelp');
      const messageDiv = document.getElementById("message");
      setTimeout(() => { try { if (messageDiv && typeof messageDiv.remove === "function") messageDiv.remove(); } catch (_) {} }, 0);

      const editWorkoutModal = document.getElementById("editWorkoutModal");
      const editExerciseInput = document.getElementById("editExerciseInput");
      const editRepsInput = document.getElementById("editRepsInput");
      const editWeightInput = document.getElementById("editWeightInput");
      const editRpeInput = document.getElementById("editRpeInput");
      const editSaveButton = document.getElementById("editSaveButton");
      const editCancelButton = document.getElementById("editCancelButton");
      const editDeleteButton = document.getElementById("editDeleteButton");

      // Login overlay
      const loginOverlay = document.getElementById("loginOverlay");
      const loginOverlayButton = document.getElementById("loginOverlayButton");
      const registerOverlayButton = document.getElementById("registerOverlayButton");
      const loginEmailOverlay = document.getElementById("loginEmailOverlay");
      const loginPasswordOverlay = document.getElementById("loginPasswordOverlay");
      const passwordConfirmInput = document.getElementById("authPasswordConfirm");
      const nicknameInput = document.getElementById("authNickname");
      const passwordError = document.getElementById("passwordError");
      const confirmPasswordError = document.getElementById("confirmPasswordError");
      const resendVerificationButton = document.getElementById("resendVerificationButton");
      const verificationNoticeOverlay = document.getElementById("verificationNoticeOverlay");
      const verificationNoticeEmail = document.getElementById("verificationNoticeEmail");
      const closeVerificationNoticeBtn = document.getElementById("closeVerificationNoticeBtn");

      const closeAccountOverlay = document.getElementById("closeAccountOverlay");
      const closeAccountOverlayX = document.getElementById("closeAccountOverlayX");
      const closeAccountPasswordInput = document.getElementById("closeAccountPasswordInput");
      const closeAccountError = document.getElementById("closeAccountError");
      const confirmCloseAccountBtn = document.getElementById("confirmCloseAccountBtn");
      const cancelCloseAccountBtn = document.getElementById("cancelCloseAccountBtn");
      const deletionSuccessOverlay = document.getElementById("deletionSuccessOverlay");
      const closeDeletionSuccessBtn = document.getElementById("closeDeletionSuccessBtn");
      const deletionSuccessOkBtn = document.getElementById("deletionSuccessOkBtn");
      // ============================
      // State
      // ============================
      let clientSideExercisesMap = new Map();
      let cachedAllWorkouts = [];
      let cachedUserId = null;
      let cachedWorkoutSource = 'unavailable';
      let editWorkoutId = null;
      let activeSortMode = "improv_desc";
      let activeExerciseKey = null;
      let activeRangeTraining = "max";
      let activeRangeProgress = "max";
      let activeCreateSetType='normal';
      let authMode = "login";
      let lastHapticIndex = null;
      let progressChartObserver = null;
      const chartTouchBindings = new WeakSet();
      let pendingVerificationEmail = "";
      let pendingVerificationPassword = "";
      let isRegisteringAccount = false;
      let currentUserProfile = null;
      let isAccountEditMode = false;
      let showVerificationOverlayAfterLogout = false;
      let justClosedAccountFlow = false;
      let forceVerificationOverlay = false;
      let ignoreNextLoggedOutSync = false;
      let showDeletionSuccessAfterLogout = false;
      let persistenceWarningShown = false;

      const chartInstances = {
        overall: { overall: null },
        progress: {
          ivPerDay: null,
          e1rmPerDay: null,
          maxWeightPerDay: null,
          volumePerDay: null,
          weightPerDay: null,
          repsPerDay: null,
        },
        sets: {
          iv: null,
          e1rm: null,
          weight: null,
          volume: null,
          reps: null,
        },
      };

      const renderRequestIds = { progress: 0, sets: 0 };

      const chartConfigs = {
        overall: {
          key: "overall",
          canvas: overallChartCanvas,
          title: "Overall Performance",
          yLabel: "Total IV",
          beginAtZero: true,
        },
        progress: [
          {
            key: "ivPerDay",
            canvas: ivPerDayChartCanvas,
            title: "IV per Day",
            yLabel: "IV",
            beginAtZero: true,
            tooltipLabel: "IV",
            reducer: (map, dayKey, item) => map.set(dayKey, (map.get(dayKey) || 0) + Number(item.intensityVolume || 0)),
          },
          {
            key: "e1rmPerDay",
            canvas: e1rmPerDayChartCanvas,
            title: "e1RM per Day",
            yLabel: "kg",
            beginAtZero: true,
            tooltipLabel: "e1RM",
            reducer: (map, dayKey, item) => map.set(dayKey, Math.max(map.get(dayKey) || 0, Number(item.e1RM || 0))),
          },
          {
            key: "maxWeightPerDay",
            canvas: maxWeightPerDayChartCanvas,
            title: "Max Weight per Day",
            yLabel: "kg",
            beginAtZero: true,
            tooltipLabel: "Max Weight",
            reducer: (map, dayKey, item) => map.set(dayKey, Math.max(map.get(dayKey) || 0, Number(item.weight || 0))),
          },
          {
            key: "volumePerDay",
            canvas: volumePerDayChartCanvas,
            title: "Volume per Day",
            yLabel: "Volume",
            beginAtZero: true,
            tooltipLabel: "Volume",
            reducer: (map, dayKey, item) => map.set(dayKey, (map.get(dayKey) || 0) + Number(item.weight || 0) * Number(item.repetitions || 0)),
          },
          {
            key: "weightPerDay",
            canvas: weightPerDayChartCanvas,
            title: "Weight per Day",
            yLabel: "kg",
            beginAtZero: true,
            tooltipLabel: "Weight",
            reducer: (map, dayKey, item) => map.set(dayKey, Math.max(map.get(dayKey) || 0, Number(item.weight || 0))),
          },
          {
            key: "repsPerDay",
            canvas: repsPerDayChartCanvas,
            title: "Repetitions per Day",
            yLabel: "Reps",
            beginAtZero: true,
            tooltipLabel: "Reps",
            reducer: (map, dayKey, item) => map.set(dayKey, (map.get(dayKey) || 0) + Number(item.repetitions || 0)),
          },
        ],
        sets: [
          { key: "iv", canvas: ivPerSetChartCanvas, title: "IV per Set", yLabel: "IV", beginAtZero: true, tooltipLabel: "IV", getValue: (item) => Number(item.intensityVolume || 0) },
          { key: "e1rm", canvas: e1rmPerSetChartCanvas, title: "e1RM per Set", yLabel: "kg", beginAtZero: true, tooltipLabel: "e1RM", getValue: (item) => Number(item.e1RM || 0) },
          { key: "weight", canvas: maxWeightPerSetChartCanvas, title: "Weight per Set", yLabel: "kg", beginAtZero: true, tooltipLabel: "Weight", getValue: (item) => Number(item.weight || 0) },
          { key: "volume", canvas: volumePerSetChartCanvas, title: "Volume per Set", yLabel: "Volume", beginAtZero: true, tooltipLabel: "Volume", getValue: (item) => Number(item.weight || 0) * Number(item.repetitions || 0) },
          { key: "reps", canvas: repsPerSetChartCanvas, title: "Repetitions per Set", yLabel: "Reps", beginAtZero: true, tooltipLabel: "Reps", getValue: (item) => Number(item.repetitions || 0) },
        ],
      };

      const dropdownConfigs = [
        { name: "progress", input: progressExerciseSearch, list: progressExerciseList, highlightedIndex: -1, onSelected: async (key) => syncExerciseAcrossTabs(key, { forceLatestSets: true, activateProgressTab: false }) },
        { name: "sets", input: setsExerciseSearch, list: setsExerciseList, highlightedIndex: -1, onSelected: async (key) => syncExerciseAcrossTabs(key, { forceLatestSets: true, activateProgressTab: false }) },
        { name: "create", input: createExerciseSearch, list: createExerciseList, highlightedIndex: -1, onSelected: async (key) => { activeExerciseKey = key; clearCreateInlineMessage(); } },
      ];

      // ============================
      // Messaging / UI helpers
      // ============================
      function removeHomeMessageElement() {
       try {
       const homeMessageEl = document.getElementById("message");
       if (!homeMessageEl) return;
       homeMessageEl.innerHTML = "";
       homeMessageEl.className = "";
       homeMessageEl.textContent = "";
       homeMessageEl.style.display = "none";
       homeMessageEl.style.visibility = "hidden";
       homeMessageEl.style.opacity = "0";
       homeMessageEl.style.pointerEvents = "none";
       homeMessageEl.style.maxHeight = "0";
       homeMessageEl.style.overflow = "hidden";
       if (typeof homeMessageEl.remove === "function") homeMessageEl.remove();
       } catch (_) {}
      }
      function clearHomeMessage() {
        removeHomeMessageElement();
      }
      function openLoginOverlay(prefillEmail = "") {
       onboarding?.close({ saveDismissal: false });
       if (verificationNoticeOverlay) {
        verificationNoticeOverlay.classList.remove('open');
        hideElementForA11y(verificationNoticeOverlay);
       }
       closeDrawer();
       closeAccountSheet();
       closeExerciseLogSheet();
       closeCreateModal();
       closeCloseAccountOverlay();
       if (deletionSuccessOverlay) {
        deletionSuccessOverlay.classList.remove('open');
        deletionSuccessOverlay.style.display = 'none';
        deletionSuccessOverlay.style.visibility = 'hidden';
        deletionSuccessOverlay.style.pointerEvents = 'none';
        hideElementForA11y(deletionSuccessOverlay);
       }
       switchToLoginMode();
       if (prefillEmail) loginEmailOverlay.value = prefillEmail;
       loginPasswordOverlay.value = '';
       if (loginOverlay) {
        loginOverlay.classList.remove('hidden');
        loginOverlay.style.display = 'flex';
        loginOverlay.style.visibility = 'visible';
        loginOverlay.style.pointerEvents = 'auto';
        showElementForA11y(loginOverlay);
       }
       lockAppBehindLoginOverlay();
       setTimeout(() => loginEmailOverlay?.focus(), 0);
      }
      function clearCreateInlineMessage() {
        if (!createExerciseValidationMessage) return;
        createExerciseValidationMessage.textContent = "";
        createExerciseValidationMessage.style.display = "none";
        createExerciseValidationMessage.classList.remove("inline-form-message");
      }
      function showCreateInlineMessage(text) {
        if (!createExerciseValidationMessage) return;
        createExerciseValidationMessage.textContent = text;
        createExerciseValidationMessage.style.display = "block";
        createExerciseValidationMessage.classList.add("inline-form-message");
      }
      function clearAuthInlineErrors() {
       if (passwordError) { passwordError.textContent = ''; passwordError.style.display = 'none'; }
       if (confirmPasswordError) { confirmPasswordError.textContent = ''; confirmPasswordError.style.display = 'none'; }
      }
      function showLoginPasswordError(message) {
       if (!passwordError) return;
       passwordError.textContent = message;
       passwordError.style.display = 'block';
      }

      function setAccountStatusUi(isLoggedIn) {
        if (accountStatusBadge) {
          accountStatusBadge.textContent = isLoggedIn ? "Logged in" : "Logged out";
          accountStatusBadge.classList.toggle("logged-in", isLoggedIn);
        }
        if (accountInfoSection) accountInfoSection.style.display = isLoggedIn ? "block" : "none";
        if (accountActionsSection) accountActionsSection.style.display = isLoggedIn ? "block" : "none";
        if (accountLoggedOutSection) accountLoggedOutSection.style.display = isLoggedIn ? "none" : "block";
      }

      function setAccountInfoValue(element, value) {
        if (!element) return;
        const normalized = value === undefined || value === null || value === "" ? "—" : String(value);
        element.textContent = normalized;
        if (element.classList) element.classList.toggle('empty', normalized === '—');
      }

      /* Obsolete profile fields are removed on the next minimized profile save. */
      function formatBirthDateForDisplay(value) {
        const normalized = normalizeBirthDateForInput(value);
        if (!normalized) return '—';
        const parts = normalized.split('-');
        if (parts.length !== 3) return normalized;
        return `${parts[2]}.${parts[1]}.${parts[0]}`;
      }

      function syncAccountViewModeFields(profile, user = auth.currentUser) {
        setAccountInfoValue(accountInfoEmail, user?.email || profile?.email || '—');
        setAccountInfoValue(accountNicknameView, profile?.nickname || '');
      }

      function normalizeBirthDateForInput(value) {
        if (!value) return "";
        const asString = String(value).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(asString)) return asString;
        const parsed = new Date(asString);
        if (Number.isNaN(parsed.getTime())) return "";
        const y = parsed.getFullYear();
        const m = String(parsed.getMonth() + 1).padStart(2, "0");
        const d = String(parsed.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      }

      function populateAccountForm(profile, user = auth.currentUser) {
       setAccountInfoValue(accountInfoEmail, user?.email || profile?.email || "—");
       if (accountNicknameInput) accountNicknameInput.value = profile?.nickname || "";
       syncAccountViewModeFields(profile, user);
      }
      function blurActiveElement() {
       const active = document.activeElement;
       if (active && typeof active.blur === 'function') active.blur();
      }
      function safelyHideOverlayAndRestoreFocus(overlayEl, fallbackEl = menuButton) {
       const active = document.activeElement;
       if (overlayEl && active && overlayEl.contains(active) && typeof active.blur === 'function') {
        try { active.blur(); } catch (_) {}
       }
       if (fallbackEl && typeof fallbackEl.focus === 'function') {
        setTimeout(() => { try { fallbackEl.focus(); } catch (_) {} }, 0);
       }
       if (overlayEl) hideElementForA11y(overlayEl);
      }
      function hideElementForA11y(el) {
       if (!el) return;
       el.setAttribute('aria-hidden', 'true');
       try { el.inert = true; } catch (_) {}
      }
      function showElementForA11y(el) {
       if (!el) return;
       el.setAttribute('aria-hidden', 'false');
       try { el.inert = false; } catch (_) {}
      }
      function lockAppBehindLoginOverlay() {
       if (!appShell) return;
       appShell.setAttribute('aria-hidden', 'true');
       try { appShell.inert = true; } catch (_) {}
      }
      function unlockAppAfterLogin() {
       if (!appShell) return;
       appShell.setAttribute('aria-hidden', 'false');
       try { appShell.inert = false; } catch (_) {}
      }
      function setVerificationNoticeText(email) {
       if (verificationNoticeEmail) verificationNoticeEmail.textContent = email || 'your email address';
      }
      function openVerificationNoticeOverlay(email) {
       clearHomeMessage();
       ignoreNextLoggedOutSync = true;
       const targetEmail = email || pendingVerificationEmail || '';
       if (targetEmail) pendingVerificationEmail = targetEmail;
       openLoginOverlay(targetEmail);
       setVerificationNoticeText(targetEmail);
       if (verificationNoticeOverlay) {
        verificationNoticeOverlay.classList.add('open');
        verificationNoticeOverlay.style.display = 'flex';
        verificationNoticeOverlay.style.visibility = 'visible';
        verificationNoticeOverlay.style.pointerEvents = 'auto';
        showElementForA11y(verificationNoticeOverlay);
       }
       setTimeout(() => closeVerificationNoticeBtn?.focus(), 0);
      }
      function closeVerificationNoticeOverlay() {
       clearHomeMessage();
       ignoreNextLoggedOutSync = false;
       if (verificationNoticeOverlay) {
        verificationNoticeOverlay.classList.remove('open');
        verificationNoticeOverlay.style.display = 'none';
        verificationNoticeOverlay.style.visibility = 'hidden';
        verificationNoticeOverlay.style.pointerEvents = 'none';
        hideElementForA11y(verificationNoticeOverlay);
       }
       openLoginOverlay(pendingVerificationEmail);
      }

      function openCloseAccountOverlay() {
       clearHomeMessage();
       closeDrawer();
       closeAccountSheet();
       closeExerciseLogSheet();
       closeCreateModal();
       if (closeAccountError) {
        closeAccountError.textContent = '';
        closeAccountError.style.display = 'none';
       }
       if (closeAccountPasswordInput) closeAccountPasswordInput.value = '';
       if (closeAccountOverlay) {
        closeAccountOverlay.style.display = 'flex';
        closeAccountOverlay.style.visibility = 'visible';
        closeAccountOverlay.style.pointerEvents = 'auto';
        closeAccountOverlay.classList.add('open');
        showElementForA11y(closeAccountOverlay);
       }
       setTimeout(() => closeAccountPasswordInput?.focus(), 0);
      }
      function closeCloseAccountOverlay() {
       if (closeAccountOverlay) {
        safelyHideOverlayAndRestoreFocus(closeAccountOverlay, menuButton);
        closeAccountOverlay.classList.remove('open');
        closeAccountOverlay.style.display = 'none';
        closeAccountOverlay.style.visibility = 'hidden';
        closeAccountOverlay.style.pointerEvents = 'none';
       }
       if (closeAccountError) {
        closeAccountError.textContent = '';
        closeAccountError.style.display = 'none';
       }
       if (closeAccountPasswordInput) closeAccountPasswordInput.value = '';
      }
      function openDeletionSuccessOverlay() {
       if (deletionSuccessOverlay) {
        deletionSuccessOverlay.style.display = 'flex';
        deletionSuccessOverlay.style.visibility = 'visible';
        deletionSuccessOverlay.style.pointerEvents = 'auto';
        deletionSuccessOverlay.classList.add('open');
        showElementForA11y(deletionSuccessOverlay);
       }
      }
      function closeDeletionSuccessOverlay() {
       if (deletionSuccessOverlay) {
        safelyHideOverlayAndRestoreFocus(deletionSuccessOverlay, menuButton);
        deletionSuccessOverlay.classList.remove('open');
        deletionSuccessOverlay.style.display = 'none';
        deletionSuccessOverlay.style.visibility = 'hidden';
        deletionSuccessOverlay.style.pointerEvents = 'none';
       }
       openLoginOverlay(pendingVerificationEmail || '');
      }

      function closeCurrentAccount() {
       const user = auth.currentUser;
       if (!user || !user.email) {
        openLoginOverlay();
        return;
       }
       openCloseAccountOverlay();
      }
      async function confirmCloseCurrentAccount() {
       const user = auth.currentUser;
       const password = (closeAccountPasswordInput?.value || '').trim();
       if (!user || !user.email) {
        if (closeAccountError) {
         closeAccountError.textContent = 'No authenticated user available.';
         closeAccountError.style.display = 'block';
        }
        return;
       }
       if (!password) {
        if (closeAccountError) {
         closeAccountError.textContent = 'Please enter your current password.';
         closeAccountError.style.display = 'block';
        }
        closeAccountPasswordInput?.focus();
        return;
       }
       if (confirmCloseAccountBtn) {
        confirmCloseAccountBtn.disabled = true;
        confirmCloseAccountBtn.textContent = 'Deleting...';
       }
       let firestoreCleanupCompleted = false;
       try {
        const credential = firebase.auth.EmailAuthProvider.credential(user.email, password);
        await user.reauthenticateWithCredential(credential);
        await deleteUserOwnedData(user.uid);
        firestoreCleanupCompleted = true;
        showDeletionSuccessAfterLogout = true;
        ignoreNextLoggedOutSync = true;
        await user.delete();
          await clearMyGymJournalLocalData(user.uid);
        syncRestDurationControls();
        closeCloseAccountOverlay();
       } catch (error) {
        showDeletionSuccessAfterLogout = false;
        ignoreNextLoggedOutSync = false;
        console.error('Delete account error:', error);
        if (closeAccountError) {
         if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') closeAccountError.textContent = 'Wrong password. Please try again.';
         else if (error.code === 'auth/requires-recent-login') closeAccountError.textContent = 'Please sign in again and retry account deletion.';
         else closeAccountError.textContent = `${firestoreCleanupCompleted ? 'Firestore cleanup completed, but the sign-in account deletion failed.' : 'Deletion stopped before Firestore cleanup completed; some data may already have been removed.'} Your account deletion is not complete. Retry with your current password; cleanup is safe to retry. If it continues to fail, contact support and provide this error: ${error.message}`;
         closeAccountError.style.display = 'block';
        }
       } finally {
        if (confirmCloseAccountBtn) {
         confirmCloseAccountBtn.disabled = false;
         confirmCloseAccountBtn.textContent = 'Confirm';
        }
       }
      }

      function setAccountEditMode(enabled) {
       isAccountEditMode = !!enabled;
       const fieldPairs = [
        [accountNicknameInput, accountNicknameView],
       ];
       fieldPairs.forEach(([input, view]) => {
        if (input) {
         input.disabled = !isAccountEditMode;
         input.style.display = isAccountEditMode ? 'block' : 'none';
        }
        if (view) {
         view.style.display = isAccountEditMode ? 'none' : 'block';
        }
       });
       if (accountInfoSection) {
        accountInfoSection.classList.toggle('profile-edit-mode', isAccountEditMode);
        accountInfoSection.classList.toggle('profile-view-mode', !isAccountEditMode);
       }
       if (accountActionsSection) accountActionsSection.classList.toggle('account-edit-mode', isAccountEditMode);
       if (accountEditToggleBtn) {
        accountEditToggleBtn.hidden = isAccountEditMode;
        accountEditToggleBtn.style.display = isAccountEditMode ? 'none' : 'block';
       }
       if (accountSaveEditBtn) {
        accountSaveEditBtn.hidden = !isAccountEditMode;
        accountSaveEditBtn.style.display = isAccountEditMode ? 'block' : 'none';
       }
       if (accountCancelEditBtn) {
        accountCancelEditBtn.hidden = !isAccountEditMode;
        accountCancelEditBtn.style.display = isAccountEditMode ? 'block' : 'none';
       }
      }
      function cancelAccountEditing() {
        populateAccountForm(currentUserProfile, auth.currentUser);
        forceAccountButtonsToViewMode();
        setAccountEditMode(false);
      }
      function forceAccountButtonsToViewMode() {
       if (accountInfoSection) {
        accountInfoSection.classList.remove('profile-edit-mode');
        accountInfoSection.classList.add('profile-view-mode');
       }
       const fieldPairs = [
        [accountNicknameInput, accountNicknameView],
       ];
       fieldPairs.forEach(([input, view]) => {
        if (input) { input.disabled = true; input.style.display = 'none'; }
        if (view) { view.style.display = 'block'; }
       });
       if (accountActionsSection) accountActionsSection.classList.remove('account-edit-mode');
       if (accountEditToggleBtn) {
        accountEditToggleBtn.hidden = false;
        accountEditToggleBtn.style.display = 'block';
       }
       if (accountSaveEditBtn) {
        accountSaveEditBtn.hidden = true;
        accountSaveEditBtn.style.display = 'none';
       }
       if (accountCancelEditBtn) {
        accountCancelEditBtn.hidden = true;
        accountCancelEditBtn.style.display = 'none';
       }
       isAccountEditMode = false;
      }
      async function loadCurrentUserProfile() {
       const user = auth.currentUser;
       if (!user) {
        currentUserProfile = null;
        populateAccountForm(null, null);
        syncAccountViewModeFields(null, null);
        forceAccountButtonsToViewMode();
        setAccountEditMode(false);
        return null;
       }
       const snap = await db.collection("users").doc(user.uid).get();
       if (auth.currentUser?.uid !== user.uid) return null;
       currentUserProfile = snap.exists ? snap.data() : null;
       populateAccountForm(currentUserProfile, user);
       syncAccountViewModeFields(currentUserProfile, user);
       forceAccountButtonsToViewMode();
       setAccountEditMode(false);
       return currentUserProfile;
      }
      function isMobileView() { return window.innerWidth <= 640; }
      function vibrateTick() {
        try {
          if (isMobileView() && typeof navigator.vibrate === "function") navigator.vibrate(8);
        } catch (_) {}
      }
      function prefersReducedMotion() { return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false; }
      function replayChartAnimation(chart) {
        if (!chart || prefersReducedMotion()) {
          chart?.update("none");
          return;
        }
        chart.reset();
        chart.update();
      }
      function ensureChartTouchFeedback(canvas, chart) {
        if (!canvas || chartTouchBindings.has(canvas)) return;
        chartTouchBindings.add(canvas);
        let startX = 0;
        let startY = 0;
        let inspecting = false;
        const inspect = (event) => {
          const touch = event.touches?.[0];
          if (!touch) return;
          const distanceX = Math.abs(touch.clientX - startX);
          const distanceY = Math.abs(touch.clientY - startY);
          if (!inspecting && distanceY > 10 && distanceY > distanceX) return;
          inspecting = true;
          const currentChart = Chart.getChart(canvas);
          if (!currentChart) return;
          const elements = currentChart.getElementsAtEventForMode(event, "index", { intersect: false }, false);
          if (!elements.length) return;
          const index = elements[0].index;
          currentChart.setActiveElements(elements);
          currentChart.tooltip?.setActiveElements(elements, { x: touch.clientX, y: touch.clientY });
          currentChart.update("none");
          if (index !== lastHapticIndex) {
            lastHapticIndex = index;
            vibrateTick();
          }
        };
        canvas.addEventListener("touchstart", (event) => {
          const touch = event.touches?.[0];
          if (!touch) return;
          startX = touch.clientX;
          startY = touch.clientY;
          inspecting = false;
          lastHapticIndex = null;
        }, { passive: true });
        canvas.addEventListener("touchmove", inspect, { passive: true });
        canvas.addEventListener("touchend", () => {
          inspecting = false;
          lastHapticIndex = null;
        }, { passive: true });
      }
      function ensureProgressChartObserver() {
        if (progressChartObserver || typeof IntersectionObserver === "undefined") return;
        progressChartObserver = new IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting || entry.intersectionRatio < 0.25) return;
            const chart = Chart.getChart(entry.target);
            if (chart) replayChartAnimation(chart);
          });
        }, { threshold: [0.25] });
      }
      function normalizeExerciseInput(input) { return String(input || "").trim().toLowerCase().replace(/\s+/g, " "); }
      function toTitleCase(text) { return String(text || "").split(" ").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "); }

      function findExerciseKeyByDisplayName(inputValue) {
        const normalizedInput = normalizeExerciseInput(inputValue);
        for (const [key, name] of clientSideExercisesMap.entries()) {
          if (normalizeExerciseInput(name) === normalizedInput) return key;
        }
        return null;
      }
      function getExerciseDisplayNameFromKey(key) { return clientSideExercisesMap.get(key) || key || ""; }
      function getExerciseMatches(rawQuery) {
        const query = normalizeExerciseInput(rawQuery);
        const rows = [];
        for (const [key, name] of clientSideExercisesMap.entries()) {
          const normalizedName = normalizeExerciseInput(name);
          const starts = query ? normalizedName.startsWith(query) : true;
          const includes = query ? normalizedName.includes(query) : true;
          if (!query || includes) rows.push({ key, name, score: starts ? 0 : 1 });
        }
        rows.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
        return rows;
      }
      function getDropdownConfigByName(name) { return dropdownConfigs.find((cfg) => cfg.name === name); }
      function hideDropdown(config) { if (config?.list) { config.list.style.display = "none"; config.highlightedIndex = -1; } }
      function selectDropdownItemElement(listEl, index) { Array.from(listEl.querySelectorAll("li")).forEach((item, idx) => item.classList.toggle("active", idx === index)); }
      function renderDropdownOptions(config, rawQuery) {
        const matches = getExerciseMatches(rawQuery);
        config.list.innerHTML = "";
        matches.forEach(({ key, name }) => {
          const li = document.createElement("li");
          li.textContent = String(name || "").toUpperCase();
          li.dataset.key = key;
          li.addEventListener("mousedown", (e) => e.preventDefault());
          li.addEventListener("click", async () => { config.input.value = name; hideDropdown(config); await config.onSelected(key); });
          config.list.appendChild(li);
        });
        if (matches.length) {
          config.list.style.display = "block";
          config.highlightedIndex = 0;
          selectDropdownItemElement(config.list, 0);
        } else hideDropdown(config);
        return matches;
      }
      async function chooseHighlightedDropdownItem(config) {
        const items = Array.from(config.list.querySelectorAll("li"));
        if (!items.length) return false;
        const index = config.highlightedIndex >= 0 ? config.highlightedIndex : 0;
        const item = items[index];
        if (!item) return false;
        const key = item.dataset.key;
        const name = getExerciseDisplayNameFromKey(key);
        config.input.value = name;
        hideDropdown(config);
        await config.onSelected(key);
        return true;
      }
      function updateDropdownHighlight(config, direction) {
        const items = Array.from(config.list.querySelectorAll("li"));
        if (!items.length) return;
        if (config.highlightedIndex < 0) config.highlightedIndex = 0;
        else config.highlightedIndex = (config.highlightedIndex + direction + items.length) % items.length;
        selectDropdownItemElement(config.list, config.highlightedIndex);
      }

      function setupExerciseAutocomplete(config) {
        if (!config.input || !config.list) return;
        config.input.addEventListener("input", async () => {
          if (config.name !== "create") {
            activeExerciseKey = null;
            if (config.name === "progress") setsExerciseSearch.value = progressExerciseSearch.value;
            if (config.name === "sets") progressExerciseSearch.value = setsExerciseSearch.value;
          }
          clearCreateInlineMessage();
          renderDropdownOptions(config, config.input.value);
          const exactKey = findExerciseKeyByDisplayName(config.input.value);
          if (exactKey && config.name !== "create") await syncExerciseAcrossTabs(exactKey, { forceLatestSets: true, activateProgressTab: false });
        });
        config.input.addEventListener("focus", () => renderDropdownOptions(config, config.input.value));
        config.input.addEventListener("keydown", async (e) => {
          if (e.key === "Escape") { hideDropdown(config); config.input.blur(); return; }
          if (e.key === "ArrowDown") { e.preventDefault(); if (config.list.style.display !== "block") renderDropdownOptions(config, config.input.value); updateDropdownHighlight(config, 1); return; }
          if (e.key === "ArrowUp") { e.preventDefault(); if (config.list.style.display !== "block") renderDropdownOptions(config, config.input.value); updateDropdownHighlight(config, -1); return; }
          if (e.key === "Enter") {
            e.preventDefault();
            if (config.name === "create") {
              if (hasCreateRequiredValues()) await saveWorkoutEntry();
              else { showCreateInlineMessage("Please enter all values before saving."); showErrorMessage("Please enter all values before saving."); }
              return;
            }
            if (config.list.style.display === "block") { const chosen = await chooseHighlightedDropdownItem(config); if (chosen) return; }
            const exactKey = findExerciseKeyByDisplayName(config.input.value);
            if (!exactKey) { showErrorMessage("Please select a valid exercise from the list."); return; }
            await syncExerciseAcrossTabs(exactKey, { forceLatestSets: true, activateProgressTab: false });
          }
        });
      }

      function isValidPassword(password) {
        return password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);
      }
      function validateRegisterInputs() {
       const password = loginPasswordOverlay.value;
       const confirmPassword = passwordConfirmInput.value;
       let isValid = true;
       if (authMode === "register") {
        const nickname = nicknameInput.value.trim();
        if (nickname.length > 80) { showLoginPasswordError("Nickname must be between 2 and 80 characters."); isValid = false; }
        if (!isValidPassword(password)) { passwordError.textContent = "Min. 8 chars, upper, lower, number, special."; passwordError.style.display = "block"; isValid = false; }
        else passwordError.style.display = "none";
        if (confirmPassword && password !== confirmPassword) { confirmPasswordError.textContent = "Passwords do not match."; confirmPasswordError.style.display = "block"; isValid = false; }
        else confirmPasswordError.style.display = "none";
        loginOverlayButton.disabled = !isValid;
        loginOverlayButton.style.opacity = loginOverlayButton.disabled ? "0.5" : "1";
       } else {
        clearAuthInlineErrors();
        loginOverlayButton.disabled = false;
        loginOverlayButton.style.opacity = "1";
       }
      }
      function switchToRegisterMode(email = "", password = "") {
       authMode = "register";
       loginEmailOverlay.value = email;
       loginPasswordOverlay.value = password;
       nicknameInput.style.display = "block";
       passwordConfirmInput.style.display = "block";
       if (loginPanelTitle) loginPanelTitle.textContent = 'Create account';
       if (loginPanelSubtitle) loginPanelSubtitle.textContent = 'Create a new account to continue.';
       clearAuthInlineErrors();
       loginOverlay.classList.remove("hidden");
       loginOverlayButton.textContent = "Create Account";
       registerOverlayButton.textContent = "Back to login";
       setTimeout(() => nicknameInput.focus(), 0);
       validateRegisterInputs();
      }
      function switchToLoginMode() {
       authMode = "login";
       nicknameInput.style.display = "none";
       passwordConfirmInput.style.display = "none";
       nicknameInput.value = "";
       passwordConfirmInput.value = "";
       if (loginPanelTitle) loginPanelTitle.textContent = 'Welcome!';
       if (loginPanelSubtitle) loginPanelSubtitle.textContent = 'Please log in to continue.';
       loginOverlayButton.textContent = "Login";
       registerOverlayButton.textContent = "Create account";
       clearAuthInlineErrors();
       validateRegisterInputs();
      }
      function resetAuthForm() {
        loginEmailOverlay.value = "";
        loginPasswordOverlay.value = "";
        nicknameInput.value = "";
        passwordConfirmInput.value = "";
        switchToLoginMode();
      }

      function baseChartOptions(titleText, yTitle, beginAtZero) {
        return {
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: prefersReducedMotion() ? 0 : 650, easing: "easeOutCubic" },
          interaction: { mode: "index", intersect: false, axis: "x" },
          elements: { point: { radius: (ctx) => (ctx.active ? 5 : 0), hoverRadius: 0, hitRadius: 20, backgroundColor: "#ffffff", borderColor: "#000000", borderWidth: 2 } },
          onHover: (event, elements) => { if (!isMobileView()) return; if (!elements || !elements.length) return; const idx = elements[0].index; if (idx !== lastHapticIndex) { lastHapticIndex = idx; vibrateTick(); } },
          scales: { y: { beginAtZero, display: false }, x: { display: true, ticks: { display: false }, grid: { drawOnChartArea: false, drawTicks: false, borderDash: [4,4], color: "rgba(255,255,255,0.2)" } } },
          plugins: { title: { display: false, text: titleText }, legend: { display: false }, tooltip: { enabled: true } },
        };
      }
      function createDataset(dataPoints) { return [{ data: dataPoints, borderColor: "rgba(255,255,255,0.85)", backgroundColor: "rgba(255,255,255,0.08)", fill: true, tension: 0.25 }]; }
      function destroyChart(chartInstance) { if (chartInstance) { chartInstance.destroy(); chartInstance = null; } return chartInstance; }
      function destroyChartByCanvas(canvas) { const existingChart = Chart.getChart(canvas); if (existingChart) existingChart.destroy(); }
      function destroyChartGroup(groupKey) { Object.keys(chartInstances[groupKey]).forEach((key) => { chartInstances[groupKey][key] = destroyChart(chartInstances[groupKey][key]); }); }
      function createManagedChart(groupKey, chartKey, canvas, labels, dataPoints, title, yLabel, beginAtZero, tooltipCallbacks = null) {
        chartInstances[groupKey][chartKey] = destroyChart(chartInstances[groupKey][chartKey]);
        destroyChartByCanvas(canvas);
        const options = baseChartOptions(title, yLabel, beginAtZero);
        if (tooltipCallbacks) options.plugins.tooltip = { callbacks: tooltipCallbacks };
          chartInstances[groupKey][chartKey] = new Chart(canvas, { type: "line", data: { labels, datasets: createDataset(dataPoints) }, options });
          const chart = chartInstances[groupKey][chartKey];
          ensureChartTouchFeedback(canvas, chart);
          if (groupKey === "progress") {
            ensureProgressChartObserver();
            progressChartObserver?.observe(canvas);
          }
      }

      function tsToDate(ts) { if (!ts) return null; if (typeof ts.toDate === "function") return ts.toDate(); if (typeof ts.seconds === "number") return new Date(ts.seconds * 1000); try { return new Date(ts); } catch { return null; } }
      function getRPEForCalculation(rpeValue) { const n = parseFloat(rpeValue); return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null; }
      function getLocalDayKey(date = new Date()) { const y = date.getFullYear(); const m = String(date.getMonth()+1).padStart(2,"0"); const d = String(date.getDate()).padStart(2,"0"); return `${y}-${m}-${d}`; }
      function getLocalDayBounds(date = new Date()) { return { start: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0,0,0,0), end: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23,59,59,999) }; }
      function formatDayKeyDE(dayKey) { return new Date(dayKey + "T00:00:00").toLocaleDateString("de-DE"); }
      function getCutoffDateForRange(rangeKey) { if (rangeKey === "max") return null; const now = new Date(); const cutoff = new Date(now); if (rangeKey === "day") cutoff.setDate(now.getDate()-1); else if (rangeKey === "week") cutoff.setDate(now.getDate()-7); else if (rangeKey === "month") cutoff.setMonth(now.getMonth()-1); else if (rangeKey === "year") cutoff.setFullYear(now.getFullYear()-1); return cutoff; }
      function filterByRange(items, rangeKey) { const cutoff = getCutoffDateForRange(rangeKey); return cutoff ? items.filter((x) => x.timestamp >= cutoff) : items; }
      function setActiveButtons(containerDiv, rangeKey) { if (!containerDiv) return; containerDiv.querySelectorAll('.range-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.range === rangeKey)); }
      function setLinkSaving(buttonEl, isSaving, originalText) { if (!buttonEl) return; if (!buttonEl.dataset.originalText) buttonEl.dataset.originalText = originalText || buttonEl.textContent || 'Save'; buttonEl.disabled = Boolean(isSaving); if (isSaving) { buttonEl.textContent = 'Saving...'; buttonEl.classList.add('saving'); buttonEl.classList.remove('accent'); } else { buttonEl.textContent = buttonEl.dataset.originalText; buttonEl.classList.remove('saving'); buttonEl.classList.add('accent'); } }
      function getExerciseDisplayName(exerciseKey, allItems) { for (let i = allItems.length - 1; i >= 0; i--) { if (allItems[i].exerciseDisplay) return allItems[i].exerciseDisplay; } return clientSideExercisesMap.get(exerciseKey) || exerciseKey; }
      function uniqueSortedDayKeys(items) { const set = new Set(); items.forEach((x) => set.add(workoutDayKey(x))); return Array.from(set).sort(); }
      function buildDailySeries(items, reducerFn) { const dayMap = new Map(); items.forEach((item) => reducerFn(dayMap, workoutDayKey(item), item)); const sortedDays = Array.from(dayMap.keys()).sort(); return { labels: sortedDays.map((day) => new Date(`${day}T12:00:00`).toLocaleDateString('de-DE')), dataPoints: sortedDays.map((day) => parseFloat((dayMap.get(day) || 0).toFixed(2))), sortedDays }; }
      function buildDailyTooltipCallbacks(daySeriesMeta, labelPrefix) { return { title: (tooltipItems) => tooltipItems?.length ? tooltipItems[0].label : '', label: (ctx) => `${labelPrefix}: ${Number(ctx.parsed.y || 0).toFixed(2)}`, afterBody: (tooltipItems) => { if (!tooltipItems?.length) return []; const meta = daySeriesMeta[tooltipItems[0].dataIndex] || {}; return [`Sets: ${meta.sets || 0}`, `Reps: ${meta.reps || 0}`, `Max Weight: ${Number(meta.maxWeight || 0).toFixed(2)} kg`]; } }; }
      function buildSetLabels(itemsForDay) { return itemsForDay.map((item, idx) => `Set ${item.setNumber ? item.setNumber : String(idx+1)}`); }
      function buildSetTooltipCallbacks(itemsForDay, valueLabel) { return { title: (tooltipItems) => { const idx = tooltipItems?.length ? tooltipItems[0].dataIndex : 0; const item = itemsForDay[idx]; const sn = item?.setNumber ? item.setNumber : String(idx + 1); return `Set ${sn}`; }, label: (ctx) => { const item = itemsForDay[ctx.dataIndex] || {}; const val = ctx.parsed.y; return [`${valueLabel}: ${Number(val).toFixed(2)}`, `Reps: ${Number(item.repetitions || 0)}`, `RPE: ${item.rpe === 0 || item.rpe ? item.rpe : '—'}`, `Weight: ${Number(item.weight || 0)}`, `e1RM: ${Number(item.e1RM || 0)}`]; } }; }
      function sortSetsWithinDay(itemsForDay) { itemsForDay.sort((a,b) => { const an = parseInt(a.setNumber,10); const bn = parseInt(b.setNumber,10); const aNum = isFinite(an) ? an : 9999; const bNum = isFinite(bn) ? bn : 9999; if (aNum !== bNum) return aNum - bNum; return a.timestamp - b.timestamp; }); }
      function setSetsMetaLabels(selectedDayKey, latestDayKey) { setsSelectedDayLabel.textContent = selectedDayKey ? formatDayKeyDE(selectedDayKey) : '—'; setsLatestDayLabel.textContent = latestDayKey ? formatDayKeyDE(latestDayKey) : '—'; }
      function populateSetsDaySelect(allItems, preferredDayKey = null) { setsDaySelect.innerHTML = ''; const dayKeys = uniqueSortedDayKeys(allItems); if (!dayKeys.length) { const opt = document.createElement('option'); opt.value=''; opt.textContent='— No days —'; setsDaySelect.appendChild(opt); return { dayKeys, latestDayKey: null }; } dayKeys.forEach((dayKey) => { const opt = document.createElement('option'); opt.value=dayKey; opt.textContent=formatDayKeyDE(dayKey); setsDaySelect.appendChild(opt); }); const latestDayKey = dayKeys[dayKeys.length - 1]; setsDaySelect.value = preferredDayKey && dayKeys.includes(preferredDayKey) ? preferredDayKey : latestDayKey; return { dayKeys, latestDayKey }; }
      function getItemsForDay(allItems, dayKey) { return allItems.filter((item) => workoutDayKey(item) === dayKey); }

      let drawerPreviousFocus = null;
      let previousBodyOverflow = '';
      function openDrawer() {
        if (drawer.classList.contains('open')) return;
        drawerPreviousFocus = menuButton;
        previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        drawer.classList.add('open');
        overlay.classList.add('open');
        overlay.setAttribute('aria-hidden', 'false');
        showElementForA11y(drawer);
        menuButton.setAttribute('aria-expanded', 'true');
        menuButton.setAttribute('aria-label', 'Close menu');
        requestAnimationFrame(() => (drawer.querySelector('.menu-item') || closeDrawerBtn).focus());
      }
      function closeDrawer() {
        if (!drawer.classList.contains('open')) return;
        drawer.classList.remove('open');
        overlay.classList.remove('open');
        overlay.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = previousBodyOverflow;
        hideElementForA11y(drawer);
        menuButton.setAttribute('aria-expanded', 'false');
        menuButton.setAttribute('aria-label', 'Open menu');
        const restoreTarget = drawerPreviousFocus?.isConnected ? drawerPreviousFocus : menuButton;
        drawerPreviousFocus = null;
        requestAnimationFrame(() => restoreTarget.focus());
      }
      function updateContextualActions() {
        const trainingVisible = trainingView.classList.contains('active') && Boolean(auth.currentUser);
        const workoutActive = Boolean(trainingMode?.state.active);
        fabBar.hidden = !trainingVisible || Boolean(document.querySelector('.modal.open, .sheet.open'));
        fabCreate.hidden = workoutActive;
        fabAddSet.hidden = !workoutActive;
        fabFinishWorkout.hidden = !workoutActive;
      }
      function updateMenuCurrent() {
        const activeView = trainingView.classList.contains('active') ? 'training' : progressView.classList.contains('active') ? 'progress' : 'sets';
        [[menuTraining, 'training'], [menuProgress, 'progress'], [menuSets, 'sets']].forEach(([item, key]) => {
          if (activeView === key) item.setAttribute('aria-current', 'page');
          else item.removeAttribute('aria-current');
        });
      }
      function activateTab(tabKey) {
        const t = tabKey === 'training'; const p = tabKey === 'progress'; const s = tabKey === 'sets';
        tabTraining.classList.toggle('active', t); tabProgress.classList.toggle('active', p); tabSets.classList.toggle('active', s);
        trainingView.classList.toggle('active', t); progressView.classList.toggle('active', p); setsView.classList.toggle('active', s);
        updateMenuCurrent();
        updateContextualActions();
        if (p) requestAnimationFrame(() => {
          progressChartObserver?.takeRecords();
          progressView.querySelectorAll('canvas').forEach((canvas) => {
            const chart = Chart.getChart(canvas);
            if (chart) replayChartAnimation(chart);
          });
        });
      }
      function toggleSortMenu(forceOpen = null) { if (!sortMenu) return; const willOpen = forceOpen !== null ? forceOpen : !sortMenu.classList.contains('open'); sortMenu.classList.toggle('open', willOpen); sortMenu.setAttribute('aria-hidden', String(!willOpen)); }
      function setSortMode(mode) { activeSortMode = mode; sortMenu.querySelectorAll('.sort-item').forEach((b) => b.classList.toggle('active', b.dataset.sort === mode)); renderOverallChartAndExercisesList(); }
      const modalReturnFocus = new WeakMap();
      function requestConfirmation({ title, description, confirmLabel, cancelLabel = 'Cancel', destructive = false }) {
        return new Promise((resolve) => {
          const returnFocus = document.activeElement;
          const modal = document.createElement('div');
          modal.className = 'modal open confirmation-modal';
          modal.setAttribute('aria-hidden', 'false');
          const overlay = document.createElement('div'); overlay.className = 'modal-overlay';
          const panel = document.createElement('section'); panel.className = 'modal-panel confirmation-panel'; panel.setAttribute('role', 'alertdialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'confirmationTitle'); panel.setAttribute('aria-describedby', 'confirmationDescription'); panel.tabIndex = -1;
          const heading = document.createElement('h2'); heading.className = 'modal-title'; heading.id = 'confirmationTitle'; heading.textContent = title;
          const message = document.createElement('p'); message.className = 'confirmation-description'; message.id = 'confirmationDescription'; message.textContent = description;
          const actions = document.createElement('div'); actions.className = 'actions confirmation-actions';
          const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'link-btn muted'; cancel.textContent = cancelLabel; cancel.dataset.close = 'true';
          const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = destructive ? 'link-btn danger confirmation-destructive' : 'link-btn accent'; confirm.textContent = confirmLabel;
          actions.append(cancel, confirm); panel.append(heading, message, actions); modal.append(overlay, panel);
          const backgroundState = [...document.body.children].map((element) => ({
            element,
            inert: element.inert,
            ariaHidden: element.getAttribute('aria-hidden'),
          }));
          document.body.appendChild(modal);
          backgroundState.forEach(({ element }) => {
            element.inert = true;
            element.setAttribute('aria-hidden', 'true');
          });
          showElementForA11y(modal);
          let settled = false;
          const finish = (accepted) => {
            if (settled) return;
            settled = true;
            modal.remove();
            backgroundState.forEach(({ element, inert, ariaHidden }) => {
              element.inert = inert;
              if (ariaHidden === null) element.removeAttribute('aria-hidden');
              else element.setAttribute('aria-hidden', ariaHidden);
            });
            if (returnFocus?.isConnected) requestAnimationFrame(() => returnFocus.focus());
            resolve(accepted);
          };
          cancel.addEventListener('click', () => finish(false));
          confirm.addEventListener('click', () => finish(true));
          overlay.addEventListener('click', () => finish(false));
          requestAnimationFrame(() => cancel.focus());
        });
      }
      let manualWorkoutLock = null;
      let createOpening = false;
      function closeCreateModal({ restoreFocus = true } = {}) {
        const wasOpen = createModal.classList.contains('open');
        const target = modalReturnFocus.get(createModal);
        blurActiveElement();
        createModal.classList.remove('open');
        hideElementForA11y(createModal);
        if (!workoutsSaving.has(auth.currentUser?.uid)) { manualWorkoutLock?.(); manualWorkoutLock = null; }
        updateContextualActions();
        if (wasOpen && restoreFocus) requestAnimationFrame(() => (target?.isConnected && !target.closest('[inert]') && target.getClientRects().length ? target : menuButton).focus());
      }
      const sheetReturnFocus = new WeakMap();
      function openBottomSheet(sheetEl, { returnToDrawer = false } = {}) { const active = document.activeElement; sheetReturnFocus.set(sheetEl, drawer.contains(active) ? menuButton : active); sheetEl.classList.add('open'); showElementForA11y(sheetEl); sheetEl.dataset.returnToDrawer = returnToDrawer ? 'true' : 'false'; updateContextualActions(); requestAnimationFrame(() => sheetEl.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]')?.focus()); }
      function closeBottomSheet(sheetEl) { const wasOpen = sheetEl.classList.contains('open'); const shouldReturnToDrawer = sheetEl.dataset.returnToDrawer === 'true'; sheetEl.classList.remove('open'); hideElementForA11y(sheetEl); sheetEl.dataset.returnToDrawer = 'false'; if (shouldReturnToDrawer) openDrawer(); else if (wasOpen) { const target = sheetReturnFocus.get(sheetEl); requestAnimationFrame(() => (target?.isConnected && !target.closest('[inert]') ? target : menuButton).focus()); } updateContextualActions(); }
      function openExerciseLogSheet({ returnToDrawer = false } = {}) { openBottomSheet(exerciseLogSheet, { returnToDrawer }); renderExerciseLog(); }
      function closeExerciseLogSheet() { closeBottomSheet(exerciseLogSheet); }
      function openAccountSheet() { closeDrawer(); forceAccountButtonsToViewMode(); setAccountEditMode(false); if (weightUnitSelect) weightUnitSelect.value = localStorage.getItem('gymJournal:weightUnit') || 'kg'; if (defaultPeriodSelect) defaultPeriodSelect.value = localStorage.getItem('gymJournal:defaultPeriod') || 'max'; if (restDurationSelect) restDurationSelect.value = String(getDefaultRestDuration()); openBottomSheet(accountSheet, { returnToDrawer: false }); loadCurrentUserProfile().then(() => { forceAccountButtonsToViewMode(); setAccountEditMode(false); }).catch(console.error); }
      function closeAccountSheet() { closeBottomSheet(accountSheet); }
      function returnToExerciseLog() { editWorkoutModal.classList.remove('open'); hideElementForA11y(editWorkoutModal); editWorkoutId = null; openBottomSheet(exerciseLogSheet, { returnToDrawer: false }); renderExerciseLog(); }
      function openEditWorkoutModal(item) {
        exerciseLogSheet.classList.remove('open'); exerciseLogSheet.setAttribute('aria-hidden', 'true'); hideElementForA11y(exerciseLogSheet);
        editWorkoutId = item.id; editExerciseInput.value = item.exerciseDisplay || item.exercise; editRepsInput.value = item.repetitions; editWeightInput.value = item.weight; editRpeInput.value = item.rpe ?? '';
        const status = document.getElementById('editWorkoutSyncStatus'); status.textContent = ''; status.hidden = true; editSaveButton.disabled = false;
        editWorkoutModal.classList.add('open'); showElementForA11y(editWorkoutModal);
        const uid = auth.currentUser?.uid;
        workoutStorage.listOperations(uid).then((operations) => {
          if (auth.currentUser?.uid !== uid || editWorkoutId !== item.id || !editWorkoutModal.classList.contains('open')) return;
          const operation = operations.find((entry) => entry.source === 'history' && entry.firestoreId === item.id);
          if (!operation) return;
          const stateText = operation.status === 'conflict' ? 'This set changed on the server. Your recovery information is retained; review history before retrying.' : operation.status === 'error' ? 'Firebase rejected this change. Your local recovery information is retained; revise or retry after reviewing the record.' : operation.operationKind === 'delete' ? 'Deletion saved locally. Pending sync.' : 'Saved locally. Will sync when online.';
          status.textContent = stateText; status.hidden = false;
          if (operation.operationKind === 'update' && operation.intent?.desired) {
            editRepsInput.value = String(operation.intent.desired.repetitions); editWeightInput.value = String(operation.intent.desired.weight); editRpeInput.value = operation.intent.desired.rpe == null ? '' : String(operation.intent.desired.rpe);
          } else if (operation.operationKind === 'delete') editSaveButton.disabled = true;
        }).catch((error) => logWorkoutOperationError('recovery-modal-read', error, 'open-edit'));
      }
      function clearChartsForLoggedOutState() { destroyChartGroup('overall'); destroyChartGroup('progress'); destroyChartGroup('sets'); setsSelectedDayLabel.textContent='—'; setsLatestDayLabel.textContent='—'; }
      function updateSyncedExerciseInputs(displayName) { progressExerciseSearch.value = displayName || ''; setsExerciseSearch.value = displayName || ''; }
      function resolveCreateExerciseFromUI() { const rawInput = createExerciseSearch.value.trim(); const exactKey = findExerciseKeyByDisplayName(rawInput); if (exactKey) return { exerciseKey: exactKey, exerciseDisplay: getExerciseDisplayNameFromKey(exactKey), isExisting: true }; return { exerciseKey: normalizeExerciseInput(rawInput), exerciseDisplay: toTitleCase(rawInput), isExisting: false }; }
      function hasCreateRequiredValues() { return createExerciseSearch.value.trim() !== '' && createRepetitionsInput.value.trim() !== '' && createWeightInput.value.trim() !== ''; }
      function validOptionalRpe(input) { return input.value.trim() === '' || (Number.isFinite(Number(input.value)) && Number(input.value) >= 0 && Number(input.value) <= 10); }
      function validateCreateRequiredValues() { if (!hasCreateRequiredValues()) { showCreateInlineMessage('Please enter all values before saving.'); showErrorMessage('Please enter all values before saving.'); return false; } if (!validOptionalRpe(createRpeInput)) { showErrorMessage('RPE must be between 0 and 10.'); return false; } clearCreateInlineMessage(); return true; }
      function validateEditRequiredValues() { const repetitions = Number(editRepsInput.value), weight = Number(editWeightInput.value); if (editExerciseInput.value.trim() === '' || editRepsInput.value.trim() === '' || editWeightInput.value.trim() === '') { showErrorMessage('Please enter all values before saving.'); return false; } if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 1000 || !Number.isFinite(weight) || weight < 0 || weight > 10000) { showErrorMessage('Enter repetitions from 1 to 1,000 and weight from 0 to 10,000 kg.'); return false; } if (!validOptionalRpe(editRpeInput)) { showErrorMessage('RPE must be between 0 and 10.'); return false; } return true; }

      // ============================
      // Data loading
      // ============================
      async function loadExercises() {
        if (!auth.currentUser) return;
       const uid = auth.currentUser.uid;
       const snapshot = await db.collection('users').doc(uid).collection('exercises').orderBy('name').get();
       if (auth.currentUser?.uid !== uid) return;
       clientSideExercisesMap.clear();
       snapshot.forEach((doc) => clientSideExercisesMap.set(doc.id, doc.data().name));
      }
      function refreshAutocompleteLists() { dropdownConfigs.forEach((config) => { renderDropdownOptions(config, config.input.value || ''); hideDropdown(config); }); }
      function logWorkoutOperationError(stage, error, operationKind = 'unknown') {
        console.error('[workout-sync]', { stage, operation: operationKind, code: error?.code || error?.name || 'unknown', authenticated: Boolean(auth.currentUser?.uid), online: navigator.onLine !== false });
      }
      function workoutOperationMessage(error, fallback = 'The workout operation needs attention.') {
        return error?.code === 'permission-denied' ? 'Firebase rejected this workout operation. Its recovery record remains on this device; review workout history and account access before retrying.' : error?.message || fallback;
      }
      async function refreshWorkoutCache(userId) {
        let snapshot;
        try { snapshot = await db.collection('workouts').where('userId', '==', userId).orderBy('timestamp', 'asc').get(); }
        catch (error) { logWorkoutOperationError('history-query', error, 'refresh'); throw error; }
        if (auth.currentUser?.uid !== userId) return;
        cachedUserId = userId;
        cachedWorkoutSource = snapshot.metadata?.fromCache ? 'cache' : 'server';
        cachedAllWorkouts = [];
        snapshot.forEach((doc) => {
          const data = doc.data();
          const timestamp = tsToDate(data.timestamp);
          if (timestamp instanceof Date && !isNaN(timestamp)) {
            cachedAllWorkouts.push({ id: doc.id, timestamp, dayKey: data.dayKey || null, exercise: data.exercise || '', exerciseDisplay: data.exerciseDisplay || null, intensityVolume: data.intensityVolume || 0, setNumber: data.setNumber || '', repetitions: data.repetitions || 0, weight: data.weight || 0, rpe: data.rpe, e1RM: data.e1RM || 0, setType: data.setType || 'normal', groupId: data.groupId || null, groupPosition: data.groupPosition || null, pendingSync: Boolean(doc.metadata?.hasPendingWrites) });
          }
        });
        try {
          const operations = (await workoutStorage.listOperations(userId)).filter((operation) => operation.source === 'history');
          for (const operation of operations) {
            const index = cachedAllWorkouts.findIndex((item) => item.id === operation.firestoreId);
            const operationStatus = operation.status === 'conflict' ? 'Conflict needs review' : operation.status === 'error' ? 'Sync needs attention' : 'Pending synchronization';
            if (operation.operationKind === 'delete' && index >= 0 && ['pending', 'uncertain'].includes(operation.status)) cachedAllWorkouts.splice(index, 1);
            else if (index >= 0 && operation.operationKind === 'delete') cachedAllWorkouts[index].syncStatus = operationStatus;
            if (operation.operationKind === 'update' && index >= 0) {
              if (['pending', 'uncertain'].includes(operation.status) && operation.intent?.desired) Object.assign(cachedAllWorkouts[index], operation.intent.desired);
              cachedAllWorkouts[index].pendingSync = true; cachedAllWorkouts[index].syncStatus = operationStatus;
            }
          }
        } catch (error) { logWorkoutOperationError('recovery-overlay', error, 'refresh'); }
      }
      function workoutRecoverySnapshot(item) {
        return { exercise: item.exercise, date: workoutDayKey(item), weight: Number(item.weight), repetitions: Number(item.repetitions), rpe: item.rpe === '' || item.rpe == null ? null : Number(item.rpe) };
      }
      function matchesWorkoutSnapshot(data, expected) {
        const date = data.dayKey || workoutDayKey({ dayKey: null, timestamp: tsToDate(data.timestamp) });
        return data.userId === auth.currentUser?.uid && data.exercise === expected.exercise && date === expected.date && Number(data.weight) === expected.weight && Number(data.repetitions) === expected.repetitions && (data.rpe ?? null) === (expected.rpe ?? null);
      }
      async function applyHistoryOperation(uid, operation) {
        return applyWorkoutRecoveryOperation({
          db, auth, storage: workoutStorage, uid, operation,
          matchesSnapshot: matchesWorkoutSnapshot,
          calculateMetrics: calculateWorkoutMetrics,
          serverTimestamp: () => firebase.firestore.FieldValue.serverTimestamp(),
          onError: (error) => logWorkoutOperationError('history-mutation', error, operation.operationKind),
        });
      }
      async function processHistoryOperations(uid) {
        if (!uid || auth.currentUser?.uid !== uid || navigator.onLine === false) return;
        const operations = await workoutStorage.listOperations(uid);
        let firstError = null;
        for (const operation of operations.filter((item) => item.source === 'history' && ['pending', 'uncertain'].includes(item.status))) {
          if (auth.currentUser?.uid !== uid) return;
          try {
            const result = await applyHistoryOperation(uid, operation);
            if (result === 'conflict') firstError ||= new Error('A workout changed on the server. Review the flagged history entry before retrying.');
          } catch (error) { firstError ||= error; }
        }
        if (auth.currentUser?.uid === uid) {
          await refreshWorkoutCache(uid);
          if (auth.currentUser?.uid === uid) { renderOverallChartAndExercisesList(); if (exerciseLogSheet.classList.contains('open')) renderExerciseLog(); }
        }
        if (firstError) throw firstError;
      }
      async function fetchWorkoutsForExercise(userId, exerciseKey) {
        if (cachedUserId === userId && cachedAllWorkouts.length) return cachedAllWorkouts.filter((item) => item.exercise === exerciseKey);
        const snapshot = await db.collection('workouts').where('userId','==',userId).where('exercise','==',exerciseKey).orderBy('timestamp','asc').get();
        const items = [];
        snapshot.forEach((doc) => { const data = doc.data(); items.push({ id: doc.id, timestamp: tsToDate(data.timestamp), dayKey: data.dayKey || null, setNumber: data.setNumber || '', intensityVolume: data.intensityVolume || 0, weight: data.weight || 0, repetitions: data.repetitions || 0, rpe: data.rpe, e1RM: data.e1RM || 0, exerciseDisplay: data.exerciseDisplay || null }); });
        return items.filter((item) => item.timestamp instanceof Date && !isNaN(item.timestamp));
      }
      function renderExerciseLog() {
        const list = document.getElementById('exerciseLogList');
        if (!list) return;
        list.innerHTML = '';
        const items = newestWorkouts(cachedAllWorkouts);
        if (!items.length) { list.innerHTML = '<li class="exercise-row">No entries yet.</li>'; return; }
        items.forEach((item) => {
          const row = document.createElement('li'); row.className = 'exercise-log-row';
          const content = document.createElement('div'); content.className = 'exercise-log-content';
          const date = document.createElement('div'); date.className = 'exercise-log-date'; date.textContent = formatDayKeyDE(workoutDayKey(item));
          const name = document.createElement('div'); name.className = 'exercise-log-name'; name.textContent = (item.exerciseDisplay || item.exercise).toUpperCase();
          const meta = document.createElement('div'); meta.className = 'exercise-log-meta'; meta.textContent = `${item.repetitions} reps × ${item.weight} kg`;
          const status = document.createElement('div'); status.className = 'exercise-log-status'; status.textContent = item.syncStatus || (item.pendingSync ? 'Pending synchronization' : cachedWorkoutSource === 'cache' ? 'From device cache' : '');
          const header = document.createElement('div'); header.className = 'exercise-log-header'; header.append(date, name); content.append(header, meta);
          if (status.textContent) content.append(status);
          const arrow = document.createElement('div'); arrow.className = 'exercise-log-arrow'; arrow.textContent = '>'; arrow.addEventListener('click', () => openEditWorkoutModal(item));
          row.append(content, arrow); list.appendChild(row);
        });
      }
      function preselectDefaultExerciseAndRender() { const firstEntry = Array.from(clientSideExercisesMap.entries())[0]; if (!firstEntry) return; const [firstKey] = firstEntry; syncExerciseAcrossTabs(firstKey, { forceLatestSets: true, activateProgressTab: false }); }

      // ============================
      // Charts
      // ============================
      function renderOverallChart(overallItems) {
        destroyChartGroup('overall');
        const dayMap = new Map();
        overallItems.forEach((item) => { const dayKey = workoutDayKey(item); dayMap.set(dayKey, (dayMap.get(dayKey) || 0) + Number(item.intensityVolume || 0)); });
        const sortedDays = Array.from(dayMap.keys()).sort();
        if (!sortedDays.length) return false;
        const labels = sortedDays.map((day) => new Date(`${day}T12:00:00`).toLocaleDateString('de-DE'));
        const dataPoints = sortedDays.map((day) => parseFloat((dayMap.get(day) || 0).toFixed(2)));
        const config = chartConfigs.overall;
        createManagedChart('overall', config.key, config.canvas, labels, dataPoints, config.title, config.yLabel, config.beginAtZero);
        return true;
      }
      function renderOverallChartAndExercisesList() {
        if (!auth.currentUser) { destroyChartGroup('overall'); exercisesListUl.innerHTML = ''; return; }
        const items = filterByRange(cachedAllWorkouts, activeRangeTraining);
        const hasOverallData = renderOverallChart(items);
        if (!hasOverallData) { exercisesListUl.innerHTML = '<li class="exercise-row" style="cursor: default;"><span class="exercise-name">No data in this range.</span><span class="exercise-metric">—</span></li>'; return; }
        const byExercise = new Map();
        items.forEach((item) => { if (!item.exercise) return; if (!byExercise.has(item.exercise)) byExercise.set(item.exercise, []); byExercise.get(item.exercise).push(item); });
        const rows = [];
        for (const [exerciseKey, exerciseItems] of byExercise.entries()) {
          const exDayMap = new Map();
          exerciseItems.forEach((item) => { const dayKey = workoutDayKey(item); if (!exDayMap.has(dayKey)) exDayMap.set(dayKey, { sumIV: 0, sets: 0 }); const value = exDayMap.get(dayKey); value.sumIV += Number(item.intensityVolume || 0); value.sets += 1; });
          const exDays = Array.from(exDayMap.keys()).sort();
          const oldestObj = exDays.length ? exDayMap.get(exDays[0]) : null;
          const newestObj = exDays.length ? exDayMap.get(exDays[exDays.length - 1]) : null;
          const oldestAvg = oldestObj && oldestObj.sets > 0 ? oldestObj.sumIV / oldestObj.sets : 0;
          const newestAvg = newestObj && newestObj.sets > 0 ? newestObj.sumIV / newestObj.sets : 0;
          let improvement = null;
          if (exDays.length >= 1 && oldestAvg > 0) improvement = exDays.length === 1 ? 0 : ((newestAvg - oldestAvg) / oldestAvg) * 100;
          rows.push({ exerciseKey, displayName: getExerciseDisplayName(exerciseKey, exerciseItems), improvement });
        }
        function isValidImprovement(value) { return value !== null && isFinite(value); }
        rows.sort((a,b) => { const aName = a.displayName || ''; const bName = b.displayName || ''; if (activeSortMode === 'alpha_asc') return aName.localeCompare(bName); if (activeSortMode === 'alpha_desc') return bName.localeCompare(aName); const aValid = isValidImprovement(a.improvement); const bValid = isValidImprovement(b.improvement); if (aValid && !bValid) return -1; if (!aValid && bValid) return 1; if (!aValid && !bValid) return aName.localeCompare(bName); if (activeSortMode === 'improv_asc') return a.improvement - b.improvement || aName.localeCompare(bName); return b.improvement - a.improvement || aName.localeCompare(bName); });
        const query = exerciseSearchInput.value.trim().toLowerCase();
        const filteredRows = query ? rows.filter((row) => (row.displayName || '').toLowerCase().includes(query)) : rows;
        exercisesListUl.innerHTML = '';
        if (!filteredRows.length) { exercisesListUl.innerHTML = '<li class="exercise-row" style="cursor: default;"><span class="exercise-name">No exercises found.</span><span class="exercise-metric">—</span></li>'; return; }
        filteredRows.forEach((row) => {
          const li = document.createElement('li'); li.className = 'exercise-row';
          const left = document.createElement('span'); left.className = 'exercise-name'; left.textContent = row.displayName;
          const right = document.createElement('span'); right.className = 'exercise-metric';
          if (row.improvement === null || !isFinite(row.improvement)) right.textContent = '—';
          else { const rounded = Math.round(row.improvement); right.textContent = `${rounded > 0 ? '+' : ''}${rounded}%`; if (rounded > 0) right.classList.add('pos'); if (rounded < 0) right.classList.add('neg'); }
          li.append(left, right);
          li.addEventListener('click', async () => { await syncExerciseAcrossTabs(row.exerciseKey, { forceLatestSets: true, activateProgressTab: true }); });
          exercisesListUl.appendChild(li);
        });
      }

      async function renderProgressChartsForExercise(exerciseKey) {
        const currentUser = auth.currentUser;
        if (!currentUser) { showErrorMessage('Please log in to see charts.'); return; }
        if (!exerciseKey) { showErrorMessage('Please select an exercise.'); return; }
        const requestId = ++renderRequestIds.progress;
        try {
          const allItems = await fetchWorkoutsForExercise(currentUser.uid, exerciseKey);
          if (requestId !== renderRequestIds.progress) return;
          const items = filterByRange(allItems, activeRangeProgress);
          destroyChartGroup('progress');
          if (!items.length) { showErrorMessage('No data in selected range.'); return; }
          const displayName = getExerciseDisplayName(exerciseKey, allItems);
          updateSyncedExerciseInputs(displayName);
          const dayMetaMap = new Map();
          items.forEach((item) => { const dayKey = workoutDayKey(item); if (!dayMetaMap.has(dayKey)) dayMetaMap.set(dayKey, { sets: 0, reps: 0, maxWeight: 0 }); const meta = dayMetaMap.get(dayKey); meta.sets += 1; meta.reps += Number(item.repetitions || 0); meta.maxWeight = Math.max(meta.maxWeight, Number(item.weight || 0)); });
          chartConfigs.progress.forEach((config) => {
            const series = buildDailySeries(items, config.reducer);
            const daySeriesMeta = series.sortedDays.map((dayKey) => dayMetaMap.get(dayKey));
            createManagedChart('progress', config.key, config.canvas, series.labels, series.dataPoints, `${config.title} – ${displayName}`, config.yLabel, config.beginAtZero, buildDailyTooltipCallbacks(daySeriesMeta, config.tooltipLabel));
          });
        } catch (error) { console.error('Error rendering progress charts:', error); showErrorMessage('Error creating progress charts.'); }
      }

      async function renderSetsChartsForExercise(exerciseKey, dayKey = null, forceLatest = false) {
        const currentUser = auth.currentUser;
        if (!currentUser) { showErrorMessage('Please log in to see charts.'); return; }
        if (!exerciseKey) { showErrorMessage('Please select an exercise.'); return; }
        const requestId = ++renderRequestIds.sets;
        try {
          const allItems = await fetchWorkoutsForExercise(currentUser.uid, exerciseKey);
          if (requestId !== renderRequestIds.sets) return;
          destroyChartGroup('sets');
          if (!allItems.length) { showErrorMessage('No data for this exercise yet.'); setSetsMetaLabels(null, null); return; }
          const dayKeysAll = uniqueSortedDayKeys(allItems);
          const latestDayKey = dayKeysAll.length ? dayKeysAll[dayKeysAll.length - 1] : null;
          const preferredDayKey = forceLatest || !dayKey ? latestDayKey : dayKey;
          const { dayKeys } = populateSetsDaySelect(allItems, preferredDayKey);
          const chosenDayKey = setsDaySelect.value || latestDayKey;
          setSetsMetaLabels(chosenDayKey, latestDayKey);
          if (!chosenDayKey) { showErrorMessage('No day available for this exercise.'); return; }
          const itemsForDay = getItemsForDay(allItems, chosenDayKey);
          if (requestId !== renderRequestIds.sets) return;
          if (!itemsForDay.length) { showErrorMessage('No sets for selected day.'); return; }
          sortSetsWithinDay(itemsForDay);
          const displayName = getExerciseDisplayName(exerciseKey, allItems);
          updateSyncedExerciseInputs(displayName);
          const dayLabel = formatDayKeyDE(chosenDayKey);
          const labels = buildSetLabels(itemsForDay);
          for (const config of chartConfigs.sets) {
            if (requestId !== renderRequestIds.sets) return;
            const dataPoints = itemsForDay.map(config.getValue);
            createManagedChart('sets', config.key, config.canvas, labels, dataPoints, `${config.title} – ${displayName} – ${dayLabel}`, config.yLabel, config.beginAtZero, buildSetTooltipCallbacks(itemsForDay, config.tooltipLabel));
          }
          if (dayKeys && dayKeys.length) {
            const index = dayKeys.indexOf(chosenDayKey);
            setsPrevDayButton.style.pointerEvents = index > 0 ? 'auto' : 'none';
            setsPrevDayButton.style.opacity = index > 0 ? '1' : '0.45';
            setsNextDayButton.style.pointerEvents = index >= 0 && index < dayKeys.length - 1 ? 'auto' : 'none';
            setsNextDayButton.style.opacity = index >= 0 && index < dayKeys.length - 1 ? '1' : '0.45';
          }
        } catch (error) { console.error('Error rendering set charts:', error); showErrorMessage('Error creating set charts.'); }
      }

      async function syncExerciseAcrossTabs(exerciseKey, { forceLatestSets = true, activateProgressTab = false } = {}) {
        if (!exerciseKey) return;
        const uid = auth.currentUser?.uid;
        if (!uid) return;
        activeExerciseKey = exerciseKey;
        const displayName = getExerciseDisplayNameFromKey(exerciseKey);
        updateSyncedExerciseInputs(displayName);
        hideDropdown(getDropdownConfigByName('progress'));
        hideDropdown(getDropdownConfigByName('sets'));
        if (activateProgressTab) activateTab('progress');
        await renderProgressChartsForExercise(exerciseKey);
        if (auth.currentUser?.uid !== uid) return;
        await renderSetsChartsForExercise(exerciseKey, null, true);
        if (auth.currentUser?.uid === uid) showSuccessMessage(`Exercise synced: ${displayName}.`);
      }

      // ============================
      // Account actions
      // ============================
      async function saveCurrentUserProfile() {
       const user = auth.currentUser;
       if (!user) {
        showErrorMessage('Please log in first.');
        return;
       }
       const nickname = (accountNicknameInput?.value || '').trim();
       if (nickname.length < 2 || nickname.length > 80) {
        showErrorMessage('Nickname must be between 2 and 80 characters.');
        accountNicknameInput?.focus();
        return;
       }
       const saveBtnText = accountSaveEditBtn ? (accountSaveEditBtn.dataset.originalText || accountSaveEditBtn.textContent || 'Save Account') : 'Save Account';
       if (accountSaveEditBtn) {
        accountSaveEditBtn.dataset.originalText = saveBtnText;
        accountSaveEditBtn.disabled = true;
        accountSaveEditBtn.textContent = 'Saving...';
        accountSaveEditBtn.classList.add('saving');
       }
       try {
        const payload = {
         nickname,
         email: user.email || '',
         address: firebase.firestore.FieldValue.delete(),
         street: firebase.firestore.FieldValue.delete(),
         postalCode: firebase.firestore.FieldValue.delete(),
         city: firebase.firestore.FieldValue.delete(),
         country: firebase.firestore.FieldValue.delete(),
         birthDate: firebase.firestore.FieldValue.delete(),
         updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        };
        await db.collection('users').doc(user.uid).set(payload, { merge: true });
        const freshSnap = await db.collection('users').doc(user.uid).get();
        currentUserProfile = freshSnap.exists ? freshSnap.data() : payload;
        populateAccountForm(currentUserProfile, user);
        syncAccountViewModeFields(currentUserProfile, user);
        userStatusParagraph.textContent = `Logged in as ${currentUserProfile?.nickname || user.email}`;
        forceAccountButtonsToViewMode();
        setAccountEditMode(false);
       } catch (error) {
        console.error('Save account error:', error);
        showErrorMessage(`Could not save account: ${error.message}`);
       } finally {
        if (accountSaveEditBtn) {
         accountSaveEditBtn.disabled = false;
         accountSaveEditBtn.textContent = saveBtnText;
         accountSaveEditBtn.classList.remove('saving');
        }
       }
      }

      async function handleAccountEditToggle() {
       if (!auth.currentUser) {
       showErrorMessage('Please log in first.');
       return;
       }
       populateAccountForm(currentUserProfile, auth.currentUser);
       setAccountEditMode(true);
       setTimeout(() => accountNicknameInput?.focus(), 0);
      }

      async function sendPasswordResetForCurrentUser() {
        const user = auth.currentUser;
        if (!user?.email) { showErrorMessage('No email address available for password reset.'); return; }
        try {
          await auth.sendPasswordResetEmail(user.email);
          showSuccessMessage(`Password reset email sent to ${user.email}.`);
        } catch (error) {
          console.error('Reset password error:', error);
          showErrorMessage(`Could not send password reset email: ${error.message}`);
        }
      }


      function groupId(prefix){return `${prefix}_${globalThis.crypto?.randomUUID?.()||Date.now()+'_'+Math.random().toString(36).slice(2)}`;}
      function exerciseSelect(){const s=document.createElement('select');s.className='advanced-exercise-select';s.innerHTML='<option value="">Select exercise</option>';Array.from(clientSideExercisesMap.entries()).sort((a,b)=>a[1].localeCompare(b[1])).forEach(([k,n])=>{const o=document.createElement('option');o.value=k;o.textContent=n;s.appendChild(o)});return s;}
      function syncDropExercise(){if(activeCreateSetType!=='dropset')return;const rows=[...advancedSetRows.querySelectorAll('.advanced-set-row')],v=rows[0]?.querySelector('select')?.value||'';rows.slice(1).forEach(r=>{const s=r.querySelector('select');s.value=v;s.disabled=true});}
      function renumberAdvancedRows(){[...advancedSetRows.querySelectorAll('.advanced-set-row')].forEach((r,i)=>{r.querySelector('.advanced-row-label').textContent=activeCreateSetType==='superset'?`Exercise ${i+1}`:(i===0?'Main Set':`Drop ${i}`);r.querySelector('.advanced-row-remove').hidden=i===0});}
      function addAdvancedRow(values={}){if(advancedSetRows.children.length>=6)return;const r=document.createElement('div');r.className='advanced-set-row';const label=document.createElement('div');label.className='advanced-row-label';const s=exerciseSelect();s.value=values.exercise||'';s.addEventListener('change',syncDropExercise);const fields=document.createElement('div');fields.className='advanced-row-fields';fields.innerHTML=`<input class="advanced-reps" type="number" min="1" max="1000" inputmode="numeric" placeholder="Reps" aria-label="Repetitions" value="${values.repetitions||''}"><input class="advanced-weight" type="number" min="0.01" max="10000" step="0.1" inputmode="decimal" placeholder="Weight kg" aria-label="Weight" value="${values.weight??''}"><input class="advanced-rpe" type="number" min="0" max="10" step="0.5" inputmode="decimal" placeholder="RPE" aria-label="RPE" value="${values.rpe??''}">`;const del=document.createElement('button');del.type='button';del.className='advanced-row-remove';del.textContent='Remove';del.onclick=()=>{r.remove();renumberAdvancedRows();syncDropExercise()};r.append(label,s,fields,del);advancedSetRows.appendChild(r);renumberAdvancedRows();syncDropExercise();}
      function setCreateType(type){activeCreateSetType=type;setTypeSelector.querySelectorAll('button').forEach(b=>{const on=b.dataset.setType===type;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});const adv=type!=='normal';normalSetEditor.hidden=adv;advancedSetEditor.hidden=!adv;if(adv){advancedSetRows.innerHTML='';advancedSetHelp.textContent=type==='superset'?'Add at least two exercises. All exercises are saved together.':'The first row is the main set. Add reduced-weight drop stages.';addAdvancedSetRowButton.textContent=type==='superset'?'Add Exercise':'Add Drop';addAdvancedRow();addAdvancedRow()}else advancedSetRows.innerHTML='';}
      function advancedEntries(){return [...advancedSetRows.querySelectorAll('.advanced-set-row')].map(r=>{const number=(selector)=>{const value=r.querySelector(selector).value;return value === '' ? NaN : Number(value);};return {exercise:r.querySelector('select').value,repetitions:number('.advanced-reps'),weight:number('.advanced-weight'),rpe:number('.advanced-rpe')};});}
      function validEntry(e,needExercise=true){return(!needExercise||e.exercise)&&Number.isInteger(e.repetitions)&&e.repetitions>0&&e.repetitions<=1000&&Number.isFinite(e.weight)&&e.weight>=0&&e.weight<=10000&&(e.rpe===null||(Number.isFinite(e.rpe)&&e.rpe>=0&&e.rpe<=10));}
      // ============================
      // Workout mutations
      // ============================
      async function getNextSetNumberForDay(userId, exerciseKey, nowDate) {
        await getFirestorePersistenceResult();
        const dayKey = getLocalDayKey(nowDate);
        let highestSetNumber = 0;
        try {
          const snapshot = await db.collection('workouts')
            .where('userId', '==', userId)
            .where('exercise', '==', exerciseKey)
            .where('dayKey', '==', dayKey)
            .get();
          snapshot.forEach((doc) => {
            const candidate = Number.parseInt(doc.data().setNumber, 10);
            if (Number.isFinite(candidate)) highestSetNumber = Math.max(highestSetNumber, candidate);
          });
        } catch (error) {
          if (navigator.onLine !== false && error?.code !== 'unavailable') { logWorkoutOperationError('set-number-query', error, 'create'); throw error; }
          cachedAllWorkouts.filter((item) => item.exercise === exerciseKey && (item.dayKey || workoutDayKey(item)) === dayKey)
            .forEach((item) => { highestSetNumber = Math.max(highestSetNumber, Number(item.setNumber) || 0); });
        }
        return highestSetNumber + 1;
      }

      function normalizeWorkoutNumber(value, { integer = false, min = 0, max = Infinity, optional = false } = {}) {
        if (value === null || value === undefined || value === "") return optional ? null : null;
        const number = Number(value);
        if (!Number.isFinite(number) || (integer && !Number.isInteger(number)) || number < min || number > max) return optional ? null : null;
        return number;
      }

      let accountGeneration = 0;
      const workoutsSaving = new Set();
      function setCreateFieldsDisabled(disabled) {
        [createExerciseSearch, createRepetitionsInput, createWeightInput, createRpeInput, addAdvancedSetRowButton, ...setTypeSelector.querySelectorAll('button'), ...advancedSetRows.querySelectorAll('input, select, button')].forEach((element) => { element.disabled = disabled; });
      }
      async function readWorkoutIntent(uid) {
        try { return await workoutStorage.getDraft(uid, 'manual'); }
        catch (_) { throw new Error('The previous workout draft could not be read from this device.'); }
      }
      async function storeWorkoutIntent(uid, intent) {
        await workoutStorage.putDraft(uid, 'manual', intent);
      }
      async function reconcileWorkoutIntent(uid, intent) {
        let result;
        try { result = await db.collection('workouts').where('userId', '==', uid).get({ source: 'server' }); }
        catch (error) { logWorkoutOperationError('manual-intent-query', error, 'reconcile'); throw error; }
        return intent.entries.every((entry, index) => {
          const document = result.docs.find((item) => item.id === entry.id);
          if (!document) return false;
          const data = document.data();
          return data.exercise === entry.exercise && data.exerciseDisplay === entry.exerciseDisplay && data.repetitions === entry.repetitions && data.weight === entry.weight && data.rpe === entry.rpe && data.dayKey === intent.dayKey && data.setType === intent.type && data.groupId === intent.groupId && data.groupPosition === (intent.groupId ? index + 1 : null);
        });
      }
      async function saveWorkoutEntry() {
        const u = auth.currentUser;
        if (!u) { showErrorMessage('Please log in first (Account).'); return; }
        const generation = accountGeneration;
        const isCurrentAccount = () => accountGeneration === generation && auth.currentUser?.uid === u.uid;
        if (workoutsSaving.has(u.uid)) return;
        workoutsSaving.add(u.uid);
        setCreateFieldsDisabled(true);
        setLinkSaving(createSaveButton, true, 'Save');
        let committed = false;
        let releaseLock;
        try {
          if (!manualWorkoutLock) manualWorkoutLock = await acquireWorkoutLock(u.uid);
          releaseLock = manualWorkoutLock;
          if (!isCurrentAccount()) return;
          let intent = await readWorkoutIntent(u.uid);
          if (intent && intent.phase === 'saving') {
            if (!await reconcileWorkoutIntent(u.uid, intent)) throw new Error('A previous workout save is unconfirmed. Check your workout history and connection; its draft has been retained.');
            committed = true;
          } else {
            if (!intent) {
              if (activeCreateSetType === 'normal' && !validateCreateRequiredValues()) return;
              let entries;
              if (activeCreateSetType === 'normal') {
                const p = resolveCreateExerciseFromUI();
                entries = [{ exercise: p.exerciseKey, exerciseDisplay: p.exerciseDisplay, repetitions: Number(createRepetitionsInput.value), weight: Number(createWeightInput.value), rpe: getRPEForCalculation(createRpeInput.value) }];
                if (!validEntry(entries[0])) throw new Error('Please enter valid values.');
              } else {
                const rows = advancedEntries().map((entry) => ({ ...entry, rpe: Number.isFinite(entry.rpe) ? entry.rpe : null }));
                if (activeCreateSetType === 'superset') {
                  if (rows.length < 2 || rows.some((entry) => !validEntry(entry))) throw new Error('A superset needs at least two complete exercises.');
                  entries = rows.map((entry) => ({ ...entry, exerciseDisplay: getExerciseDisplayNameFromKey(entry.exercise) }));
                } else {
                  if (rows.length < 2 || !validEntry(rows[0]) || rows.slice(1).some((entry) => !validEntry(entry, false))) throw new Error('A drop set needs a complete main set and at least one complete drop.');
                  entries = rows.map((entry) => ({ ...entry, exercise: rows[0].exercise, exerciseDisplay: getExerciseDisplayNameFromKey(rows[0].exercise) }));
                }
              }
              const now = new Date();
              intent = { uid: u.uid, phase: 'prepared', type: activeCreateSetType, date: now.toISOString(), dayKey: getLocalDayKey(now), groupId: activeCreateSetType === 'normal' ? null : groupId(activeCreateSetType), entries: entries.map((entry) => ({ ...entry, id: db.collection('workouts').doc().id })) };
              await storeWorkoutIntent(u.uid, intent);
            }
            if (intent.uid !== u.uid) throw new Error('This workout draft belongs to another account.');
            const now = new Date(intent.date), batch = db.batch(), next = new Map(), exercises = new Map();
            for (let i = 0; i < intent.entries.length; i += 1) {
              const entry = intent.entries[i];
              if (!next.has(entry.exercise)) next.set(entry.exercise, await getNextSetNumberForDay(u.uid, entry.exercise, now));
              if (!isCurrentAccount()) throw new Error('The signed-in account changed.');
              const setNumber = normalizeWorkoutNumber(next.get(entry.exercise), { integer: true, min: 1, max: 1000 });
              if (setNumber === null || !validEntry(entry)) throw new Error('Please enter valid values.');
              next.set(entry.exercise, setNumber + 1);
              const metrics = calculateWorkoutMetrics(entry);
              batch.set(db.collection('workouts').doc(entry.id), { userId: u.uid, exercise: entry.exercise, exerciseDisplay: entry.exerciseDisplay, repetitions: entry.repetitions, weight: entry.weight, setNumber, dayKey: intent.dayKey, rpe: entry.rpe, e1RM: normalizeWorkoutNumber(metrics.e1RM, { min: 0, optional: true }), intensityVolume: normalizeWorkoutNumber(metrics.intensityVolume, { min: 0, optional: true }), timestamp: firebase.firestore.Timestamp.fromDate(new Date(now.getTime() + i)), setType: intent.type, groupId: intent.groupId, groupPosition: intent.groupId ? i + 1 : null });
              exercises.set(entry.exercise, entry.exerciseDisplay);
            }
            exercises.forEach((name, key) => batch.set(db.collection('users').doc(u.uid).collection('exercises').doc(key), { name, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }));
            intent.phase = 'saving'; await storeWorkoutIntent(u.uid, intent);
            const commitPromise = batch.commit();
            if (navigator.onLine === false) {
              commitPromise.then(async () => {
                if (auth.currentUser?.uid !== u.uid) return;
                committed = true;
                await workoutStorage.deleteDraft(u.uid, 'manual');
                showSuccessMessage('Workout saved to Firebase.');
                await refreshWorkoutCache(u.uid).catch(() => undefined);
              }).catch(async (error) => {
                if (auth.currentUser?.uid !== u.uid) return;
                if (!committed && (error?.code === 'permission-denied' || error?.code === 'invalid-argument')) { intent.phase = 'rejected'; await storeWorkoutIntent(u.uid, intent); }
                showErrorMessage(committed ? 'Saved to Firebase, but its local recovery record could not be cleared.' : (error?.message || 'The saved workout is still waiting for Firebase.'));
              });
              closeCreateModal({ restoreFocus: false });
              showSuccessMessage('Saved locally. Pending synchronization.');
              return;
            }
            try { await commitPromise; committed = true; }
            catch (error) {
              if (isCurrentAccount() && (error?.code === 'permission-denied' || error?.code === 'invalid-argument')) { intent.phase = 'rejected'; await storeWorkoutIntent(u.uid, intent); }
              throw error;
            }
          }
          if (!isCurrentAccount()) return;
          try { await workoutStorage.deleteDraft(u.uid, 'manual'); }
          catch (_) { showErrorMessage('Workout saved to Firebase, but its local recovery record could not be cleared. Verify it in history.'); }
          showSuccessMessage(`Saved ${intent.type === 'normal' ? intent.entries[0].exerciseDisplay : intent.type === 'superset' ? 'superset' : 'drop set'}.`);
          closeCreateModal({ restoreFocus: false });
          try {
            await loadExercises(); if (!isCurrentAccount()) return;
            await refreshWorkoutCache(u.uid); if (!isCurrentAccount()) return;
            refreshAutocompleteLists(); activeExerciseKey = intent.entries[0].exercise; activateTab('progress'); tabProgress.focus();
            await syncExerciseAcrossTabs(activeExerciseKey, { forceLatestSets: true, activateProgressTab: false }); renderOverallChartAndExercisesList();
          } catch (_) { showErrorMessage('Workout saved, but the display could not refresh.'); }
        } catch (error) {
          if (isCurrentAccount()) {
            const message = committed ? 'Workout saved to Firebase, but its local recovery record could not be cleared.' : (error?.message || 'The workout could not be saved.');
            showCreateInlineMessage(message); showErrorMessage(message);
          }
        } finally {
          workoutsSaving.delete(u.uid);
          if (!createModal.classList.contains('open') || !isCurrentAccount()) { releaseLock?.(); if (manualWorkoutLock === releaseLock) manualWorkoutLock = null; }
          if (isCurrentAccount()) {
            let hasIntent = true;
            try { hasIntent = !!await readWorkoutIntent(u.uid); } catch (_) {}
            document.getElementById('discardWorkoutIntentButton').hidden = !hasIntent;
            setCreateFieldsDisabled(hasIntent);
            setLinkSaving(createSaveButton, false, 'Save');
          }
        }
      }

      async function openCreateModal() {
        const uid = auth.currentUser?.uid;
        if (!uid) { showErrorMessage('Please log in first (Account).'); return; }
        if (createOpening) return;
        createOpening = true;
        let intent;
        try {
          if (!manualWorkoutLock) manualWorkoutLock = await acquireWorkoutLock(uid);
          if (auth.currentUser?.uid !== uid) { manualWorkoutLock?.(); manualWorkoutLock = null; return; }
            intent = await readWorkoutIntent(uid);
        } catch (error) { manualWorkoutLock?.(); manualWorkoutLock = null; showErrorMessage(error.message); return; }
        finally { createOpening = false; }
        modalReturnFocus.set(createModal, document.activeElement); createModal.classList.add('open'); showElementForA11y(createModal); updateContextualActions();
        createExerciseSearch.value = ''; createRepetitionsInput.value = ''; createWeightInput.value = ''; createRpeInput.value = '8';
        setCreateType(intent?.type || 'normal');
        if (intent) {
          if (intent.type === 'normal') {
            const entry = intent.entries[0]; createExerciseSearch.value = entry.exerciseDisplay; createRepetitionsInput.value = entry.repetitions; createWeightInput.value = entry.weight; createRpeInput.value = entry.rpe ?? '';
          } else {
            advancedSetRows.innerHTML = ''; intent.entries.forEach(addAdvancedRow);
          }
          showCreateInlineMessage('A previous submission is retained. Save will verify or retry these unchanged values.');
        } else clearCreateInlineMessage();
        document.getElementById('discardWorkoutIntentButton').hidden = !intent;
        setCreateFieldsDisabled(!!intent || workoutsSaving.has(uid));
        setLinkSaving(createSaveButton, workoutsSaving.has(uid), 'Save'); setTimeout(() => (intent ? createSaveButton : createExerciseSearch).focus(), 60);
      }
      async function saveEditedWorkout() {
        if (!editWorkoutId || editSaveButton.disabled || !validateEditRequiredValues()) return;
        const uid = auth.currentUser?.uid, id = editWorkoutId;
        if (!uid) { showErrorMessage('Please log in again before editing this workout.'); return; }
        const existing = cachedAllWorkouts.find((item) => item.id === id);
        if (!existing) { showErrorMessage('This workout is no longer available in the current history. Refresh history before editing.'); return; }
        const expected = workoutRecoverySnapshot(existing);
        const desired = { ...expected, repetitions: Number(editRepsInput.value), weight: Number(editWeightInput.value), rpe: editRpeInput.value.trim() === '' ? null : Number(editRpeInput.value) };
        const operation = { uid, firestoreId: id, source: 'history', operationKind: 'update', status: 'pending', intent: { expected, desired } };
        editSaveButton.disabled = true; editCancelButton.disabled = true;
        try {
          await workoutStorage.putOperation(operation);
          if (auth.currentUser?.uid !== uid) return;
          if (navigator.onLine === false) {
            Object.assign(existing, desired, { pendingSync: true, syncStatus: 'Pending synchronization' });
            returnToExerciseLog(); renderExerciseLog(); renderOverallChartAndExercisesList();
            showSuccessMessage('Saved locally. Will sync when online.');
            return;
          }
          const result = await applyHistoryOperation(uid, operation);
          if (result === 'conflict') throw new Error('This workout changed on the server. Your edit is saved locally; review the newer history before retrying.');
          if (auth.currentUser?.uid !== uid) return;
          returnToExerciseLog(); renderExerciseLog(); renderOverallChartAndExercisesList();
          showSuccessMessage('Entry updated and confirmed by Firebase.');
          try { await refreshWorkoutCache(uid); renderExerciseLog(); renderOverallChartAndExercisesList(); }
          catch (error) { logWorkoutOperationError('post-edit-refresh', error, 'update'); }
          if (activeExerciseKey && auth.currentUser?.uid === uid) await syncExerciseAcrossTabs(activeExerciseKey, { forceLatestSets: false, activateProgressTab: false }).catch((error) => logWorkoutOperationError('post-edit-exercise-refresh', error, 'update'));
        } catch (error) {
          if (auth.currentUser?.uid === uid) showErrorMessage(workoutOperationMessage(error, 'The entry is retained locally but needs attention before it can sync.'));
        } finally { editSaveButton.disabled = false; editCancelButton.disabled = false; }
      }

      // ============================
      // Optional active training mode
      // ============================
      let trainingMode = null;
      let trainingLock = null;
      let trainingStarting = false;
      function releaseTrainingLock() { trainingLock?.(); trainingLock = null; }
      function renderTrainingMode(state) {
       if (!trainingSetList) return;
       const exerciseOptions = Array.from(clientSideExercisesMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
       const currentExercise = state.exercise || '';
       trainingModeExercise.replaceChildren(new Option('Select an exercise', ''), ...exerciseOptions.map(([key, name]) => new Option(name, key)), new Option('Create new exercise…', '__create_new__'));
       trainingModeExercise.value = currentExercise;
       trainingModeExercise.onchange = () => {
        if (trainingModeExercise.value === '__create_new__') {
          trainingModeExercise.value = currentExercise;
          document.getElementById('trainingExerciseCreate').hidden = false;
          document.getElementById('trainingExerciseName').focus();
          return;
        }
        document.getElementById('trainingExerciseCreate').hidden = true;
        try { trainingMode.setExercise(trainingModeExercise.value); } catch (error) { showErrorMessage(error.message); }
        renderTrainingMode(trainingMode.state);
       };
       trainingModeDate.textContent = state.date || getLocalDayKey();
       const previousSets = currentExercise ? previousSession(cachedAllWorkouts, currentExercise, state.date) : [];
       const visibleSets = state.sets.filter((set) => (set.boundExercise || currentExercise) === currentExercise && set.phase !== 'deleting');
       trainingSetList.replaceChildren();
       visibleSets.forEach((set, index) => {
        const row = document.createElement('div'); row.className = 'training-set-row';
        row.dataset.setId = set.id; row.dataset.phase = set.phase || 'unsaved';
        const suggestion = set.suggestion || null;
        const suggestedWeight = suggestion?.weight;
        const suggestedReps = suggestion?.repetitions;
        const suggestedRpe = suggestion?.rpe;
        row.innerHTML = `<span class="training-set-number">${index + 1}</span><input class="training-set-weight" type="number" inputmode="decimal" min="0" placeholder="kg" aria-label="Set ${index + 1} weight"><input class="training-set-reps" type="number" inputmode="numeric" min="1" placeholder="reps" aria-label="Set ${index + 1} repetitions"><input class="training-set-rpe" type="number" inputmode="decimal" min="0" max="10" step="any" placeholder="RPE" aria-label="Set ${index + 1} RPE, optional"><span class="training-set-status" aria-live="polite"></span>`;
        const [weight, reps, rpe] = row.querySelectorAll('input');
        weight.value = set.weight ?? ''; reps.value = set.repetitions ?? ''; rpe.value = set.rpe ?? '';
        if (set.phase === 'deleting' || set.phase === 'error' && set.pending?.kind === 'delete') [weight, reps, rpe].forEach((input) => { input.disabled = true; });
        if (weight.value === '' && suggestedWeight != null) weight.placeholder = String(suggestedWeight);
        if (reps.value === '' && suggestedReps != null) reps.placeholder = String(suggestedReps);
        if (rpe.value === '' && suggestedRpe != null) rpe.placeholder = String(suggestedRpe);
        weight.addEventListener('input', () => trainingMode.updateSet(set.id, { weight: weight.value }));
        reps.addEventListener('input', () => trainingMode.updateSet(set.id, { repetitions: reps.value }));
        rpe.addEventListener('input', () => trainingMode.updateSet(set.id, { rpe: rpe.value }));
        row.querySelector('.training-set-status').textContent = trainingMode.status(set);
        const exerciseLabel = document.createElement('span');
        exerciseLabel.className = 'training-set-exercise';
        const boundExercise = set.boundExercise || set.confirmed?.exercise || set.pending?.snapshot?.exercise || currentExercise;
        exerciseLabel.textContent = boundExercise ? getExerciseDisplayNameFromKey(boundExercise) : 'Select an exercise';
        row.appendChild(exerciseLabel);
        if (suggestion && suggestedWeight != null && suggestedReps != null) {
          const accept = document.createElement('button');
          accept.type = 'button'; accept.className = 'link-btn muted training-set-suggestion'; accept.textContent = 'Use previous set values';
          accept.addEventListener('click', () => {
            trainingMode.updateSet(set.id, { weight: String(suggestedWeight), repetitions: String(suggestedReps), rpe: suggestedRpe == null ? '' : String(suggestedRpe) });
            renderTrainingMode(trainingMode.state);
          });
          row.appendChild(accept);
        }
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'link-btn muted training-set-delete';
        remove.textContent = set.phase === 'deleting' ? 'Retry' : '×';
        remove.setAttribute('aria-label', `${set.phase === 'deleting' ? 'Retry deletion of' : 'Delete'} set ${index + 1}`);
        remove.disabled = set.phase === 'saving' || Boolean(set.deleteRunning);
        remove.addEventListener('click', async () => {
          if ((set.confirmed || set.phase === 'deleting' || set.phase === 'error' && set.pending?.kind === 'delete') && !await requestConfirmation({ title: 'Delete workout set?', description: navigator.onLine === false ? 'This set will be removed from this device now and the deletion will sync when connectivity returns.' : 'This set will be removed from workout history.', confirmLabel: 'Delete Set', destructive: true })) return;
          if (set.phase === 'uncertain' && !await requestConfirmation({ title: 'Review this workout set?', description: 'This save may have reached workout history. Reconcile it before removing the recovery row.', confirmLabel: 'Review', destructive: true })) return;
          remove.disabled = true;
          try {
            await trainingMode.removeSet(set.id, deleteTrainingSet);
            if (navigator.onLine === false && (set.confirmed || set.pending?.kind === 'delete')) showSuccessMessage('Deletion saved locally. Pending sync.');
            renderTrainingMode(trainingMode.state);
          } catch (error) { showErrorMessage(error.message || 'The set could not be deleted.'); renderTrainingMode(trainingMode.state); }
        });
        row.appendChild(remove);
        if (['legacy', 'conflict', 'error'].includes(set.phase) && !set.pending) {
          const discard = document.createElement('button');
          discard.type = 'button'; discard.className = 'link-btn muted training-set-suggestion'; discard.textContent = 'Discard local recovery row';
          discard.addEventListener('click', async () => {
            if (!await requestConfirmation({ title: 'Remove local recovery row?', description: 'This removes only the local recovery row. It will not delete a Firestore record. Check workout history first.', confirmLabel: 'Remove Row', destructive: true })) return;
            try { await trainingMode.discardSet(set.id); renderTrainingMode(trainingMode.state); }
            catch (error) { showErrorMessage(error.message || 'The recovery row could not be removed.'); }
          });
          row.appendChild(discard);
        }
        trainingSetList.appendChild(row);
       });
       if (!visibleSets.length) trainingSetList.innerHTML = `<div class="empty-state"><strong>${currentExercise ? 'No sets yet' : 'Select an exercise'}</strong><span>${currentExercise ? 'Choose Add set when you are ready to record a set.' : 'Choose an exercise before adding sets.'}</span></div>`;
       addTrainingSetButton.disabled = !currentExercise;
       addTrainingSetButton.textContent = 'Add set';
      }
      async function createTrainingExercise(rawName) {
       const user = auth.currentUser;
       const uid = user?.uid;
       const name = String(rawName || '').trim().replace(/\s+/g, ' ');
       const key = normalizeExerciseInput(name);
       if (!uid) throw new Error('Please log in first.');
       if (!name || !key) throw new Error('Enter an exercise name.');
       if (name.length > 80 || key.includes('/') || key === '.' || key === '..') throw new Error('Enter a valid exercise name without slashes.');
       const duplicate = Array.from(clientSideExercisesMap.entries()).find(([, existingName]) => normalizeExerciseInput(existingName) === key);
       if (duplicate) return { key: duplicate[0], name: duplicate[1], existing: true };
       const ref = db.collection('users').doc(uid).collection('exercises').doc(key);
       let savedName = toTitleCase(name);
       await db.runTransaction(async (transaction) => {
        const existing = await transaction.get(ref);
        if (existing.exists) { savedName = existing.data().name || savedName; return; }
        if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed.');
        transaction.set(ref, { name: savedName, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
       });
       if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed.');
       clientSideExercisesMap.set(key, savedName);
       refreshAutocompleteLists();
       return { key, name: savedName, existing: false };
      }
      async function deleteTrainingSet({ uid, set, snapshot }) {
       await saveTrainingSet({ uid, set, snapshot, kind: 'delete' });
       if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed.');
       if (cachedUserId === uid) cachedAllWorkouts = cachedAllWorkouts.filter((item) => item.id !== set.firestoreId);
       if (auth.currentUser?.uid === uid) { renderOverallChartAndExercisesList(); if (exerciseLogSheet.classList.contains('open')) renderExerciseLog(); }
      }
      function addTrainingSet() {
       const exercise = trainingMode?.state.exercise;
       if (!exercise) { showErrorMessage('Select an exercise before adding a set.'); return; }
       const exerciseRows = trainingMode.state.sets.filter((set) => (set.boundExercise || exercise) === exercise);
       const positions = exerciseRows.map((set, index) => Number(set.setPosition) || index + 1);
       const setPosition = Math.max(0, ...positions) + 1;
       const previousSets = previousSession(cachedAllWorkouts, exercise, trainingMode.state.date);
       const suggestion = previousSets[setPosition - 1] || null;
       trainingMode.addSet({ rpe: suggestion?.rpe != null ? '' : '8', suggestion, setPosition });
       renderTrainingMode(trainingMode.state);
      }
      async function prepareTrainingSet({ uid, snapshot, kind }) {
       if (kind !== 'create') return undefined;
       return getNextSetNumberForDay(uid, snapshot.exercise, new Date(`${snapshot.date}T12:00:00`));
      }
      async function saveTrainingSet({ uid, set, snapshot, kind, prepared }) {
        await getFirestorePersistenceResult();
        if (auth.currentUser?.uid !== uid) throw Object.assign(new Error('The signed-in account changed.'), { beforeWrite: true });
        const { exercise, date, repetitions, weight, rpe } = snapshot;
        const ref = db.collection('workouts').doc(set.firestoreId);
        if (kind === 'delete') {
          if (navigator.onLine === false) await ref.delete();
          else await db.runTransaction(async (transaction) => {
            const existing = await transaction.get(ref);
            if (!existing.exists) return;
            const data = existing.data();
            const storedDate = data.dayKey || workoutDayKey({ dayKey: null, timestamp: tsToDate(data.timestamp) });
            if (auth.currentUser?.uid !== uid || data.userId !== uid || data.exercise !== snapshot.exercise || storedDate !== snapshot.date || data.weight !== snapshot.weight || data.repetitions !== snapshot.repetitions || (data.rpe ?? null) !== (snapshot.rpe ?? null)) throw Object.assign(new Error('This set no longer matches the saved workout. Refresh history before deleting it.'), { code: 'conflict' });
            transaction.delete(ref);
          });
        } else {
          const metrics = calculateWorkoutMetrics({ repetitions, weight, rpe });
          if (kind === 'update') {
            await db.runTransaction(async (transaction) => {
              const existing = await transaction.get(ref);
              const data = existing.data(), expected = set.confirmed;
              if (!existing.exists || !expected || data.userId !== uid || data.exercise !== expected.exercise || data.dayKey !== expected.date || data.weight !== expected.weight || data.repetitions !== expected.repetitions || (data.rpe ?? null) !== (expected.rpe ?? null)) throw Object.assign(new Error('This set changed in the workout editor. Check history before discarding this draft row.'), { code: 'conflict' });
              if (auth.currentUser?.uid !== uid) throw Object.assign(new Error('The signed-in account changed.'), { beforeWrite: true });
              transaction.update(ref, { repetitions, weight, rpe, e1RM: metrics.e1RM, intensityVolume: metrics.intensityVolume, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
            });
          } else {
            await ref.set({ userId: uid, exercise, exerciseDisplay: getExerciseDisplayNameFromKey(exercise), repetitions, weight, rpe, e1RM: metrics.e1RM, intensityVolume: metrics.intensityVolume, setNumber: prepared, dayKey: date, timestamp: firebase.firestore.Timestamp.fromDate(new Date(set.startedAt || Date.now())), setType: 'normal', groupId: null, groupPosition: null, trainingMode: true, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
          }
        }
        if (auth.currentUser?.uid === uid) refreshWorkoutCache(uid).then(() => { if (auth.currentUser?.uid === uid) { renderOverallChartAndExercisesList(); if (document.getElementById('exerciseLogSheet')?.classList.contains('open')) renderExerciseLog(); } }).catch((error) => logWorkoutOperationError('post-write-refresh', error, kind));
      }
      async function reconcileTrainingSet({ uid, set, snapshot }) {
        await getFirestorePersistenceResult();
        try {
          const result = await db.collection('workouts').doc(set.firestoreId).get({ source: 'server' });
          if (!result.exists) return set.pending?.kind === 'delete' ? true : false;
          const data = result.data();
          if (data.userId !== uid) return 'conflict';
          const matches = (expected) => !!expected && data.exercise === expected.exercise && data.dayKey === expected.date && data.weight === expected.weight && data.repetitions === expected.repetitions && (data.rpe ?? null) === (expected.rpe ?? null);
          if (matches(snapshot)) return set.pending?.kind === 'delete' ? 'not-applied' : true;
          if (set.pending?.kind === 'update' && matches(set.confirmed)) return 'not-applied';
          return 'conflict';
        } catch (error) { logWorkoutOperationError('reconcile-document-read', error, set.pending?.kind || 'unknown'); throw error; }
      }
      function updateTrainingStatus(state) {
       if (!trainingMode) return;
       let needsRender = false;
       state.sets.forEach((set) => {
        const row = [...trainingSetList.querySelectorAll('.training-set-row')].find((item) => item.dataset.setId === set.id);
        if (row) {
          row.querySelector('.training-set-status').textContent = trainingMode.status(set);
          if (row.dataset.phase !== set.phase) needsRender = true;
        }
       });
       if (needsRender && state.active) renderTrainingMode(state);
       const statuses = state.sets.map(trainingMode.status);
       const summary = statuses.includes('Conflict') ? 'Conflict needs review' : statuses.includes('Error') ? 'Save needs attention' : statuses.includes('Pending synchronization') ? 'Pending synchronization' : statuses.length && statuses.every((status) => status === 'Saved to Firebase') ? 'Saved to Firebase' : statuses.length && statuses.every((status) => status === 'Saved locally' || status === 'Unsaved') ? 'Saved locally' : statuses.length ? 'Saved locally' : '';
        const connection = navigator.onLine === false ? 'Offline' : cachedWorkoutSource === 'cache' ? 'Cached history' : '';
        document.getElementById('trainingModeStatus').textContent = [summary, connection].filter(Boolean).join(' · ');
      }
      function updateTrainingTimer({ detail }) { if (!restTimerValue) return; const seconds = Math.max(0, detail.remaining); restTimerValue.textContent = !detail.started ? 'Ready' : seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Rest complete'; restTimerState.textContent = detail.paused ? 'Paused' : !detail.started || seconds ? 'Rest timer' : 'Ready for the next set'; restTimerPauseButton.textContent = detail.paused ? 'Resume' : 'Pause'; }
      document.addEventListener('gymjournal:timer', updateTrainingTimer);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && trainingMode?.state.active) trainingMode.refreshTimer(); });
      startTrainingModeButton?.addEventListener('click', async () => {
        const uid = auth.currentUser?.uid;
        if (!uid) { openLoginOverlay(); return; }
        if (trainingStarting) return;
        trainingStarting = true;
        try {
          if (!trainingLock) trainingLock = await acquireWorkoutLock(uid);
          if (auth.currentUser?.uid !== uid) { releaseTrainingLock(); return; }
          await trainingMode.start('');
          openBottomSheet(trainingModeSheet);
          renderTrainingMode(trainingMode.state);
        } catch (error) { releaseTrainingLock(); showErrorMessage(error.message); }
        finally { trainingStarting = false; }
      });
      addTrainingSetButton?.addEventListener('click', addTrainingSet);
      document.getElementById('cancelTrainingExercise')?.addEventListener('click', () => {
       document.getElementById('trainingExerciseCreate').hidden = true;
       document.getElementById('trainingExerciseError').textContent = '';
       document.getElementById('trainingExerciseName').value = '';
       trainingModeExercise.value = trainingMode.state.exercise || '';
      });
      document.getElementById('saveTrainingExercise')?.addEventListener('click', async () => {
       const input = document.getElementById('trainingExerciseName');
       const error = document.getElementById('trainingExerciseError');
       const button = document.getElementById('saveTrainingExercise');
       button.disabled = true; error.textContent = '';
       try {
        const result = await createTrainingExercise(input.value);
        if (!trainingMode?.state.active) return;
        trainingMode.setExercise(result.key);
        document.getElementById('trainingExerciseCreate').hidden = true;
        input.value = '';
        addTrainingSet();
       } catch (failure) { error.textContent = failure.message || 'The exercise could not be saved.'; }
       finally { button.disabled = false; }
      });
      finishTrainingButton?.addEventListener('click', async () => {
        if (!trainingMode?.state.active || finishTrainingButton.disabled) return;
        const uid = auth.currentUser?.uid;
        finishTrainingButton.disabled = true;
        finishTrainingButton.setAttribute('aria-busy', 'true');
        finishTrainingButton.textContent = 'Saving…';
        try {
          await trainingMode.finish();
          releaseTrainingLock();
          closeBottomSheet(trainingModeSheet);
          showSuccessMessage('Training session saved.');
        } catch (error) {
          if (auth.currentUser?.uid === uid) showErrorMessage(workoutOperationMessage(error, 'The training session could not be saved.'));
        } finally {
          finishTrainingButton.disabled = false;
          finishTrainingButton.removeAttribute('aria-busy');
          finishTrainingButton.textContent = 'Finish training';
          updateContextualActions();
        }
      });
      leaveTrainingModeButton?.addEventListener('click', async () => {
        try {
          await trainingMode.leave();
          closeBottomSheet(trainingModeSheet);
          showSuccessMessage('Draft kept on this device. Any started save may still complete.');
          trainingMode.flush().catch(() => {}).finally(() => { if (!trainingMode.state.active) releaseTrainingLock(); });
        } catch (error) { showErrorMessage(error.message || 'Could not preserve your draft.'); }
      });
      restTimerAddButton?.addEventListener('click', () => trainingMode?.addRest(30));
      restTimerPauseButton?.addEventListener('click', () => trainingMode?.pause());

      // ============================
      // Auth
      // ============================
      async function loginFromOverlay() {
       await authPersistenceReady;
       const email = loginEmailOverlay.value.trim();
       const password = loginPasswordOverlay.value;
       clearAuthInlineErrors();
       if (!email) {
        showLoginPasswordError('Please enter your email.');
        loginEmailOverlay?.focus();
        return;
       }
       if (!password) {
        showLoginPasswordError('Please enter your password.');
        loginPasswordOverlay?.focus();
        return;
       }
       if (authMode === 'login') {
        try {
         const cred = await auth.signInWithEmailAndPassword(email, password);
         if (!cred.user.emailVerified) {
          pendingVerificationEmail = email;
          pendingVerificationPassword = password;
          try { await cred.user.sendEmailVerification(); } catch (verificationError) { console.warn('Verification email could not be resent:', verificationError); }
          ignoreNextLoggedOutSync = true;
          await auth.signOut();
          openVerificationNoticeOverlay(email);
          return;
         }
         resendVerificationButton.style.display = 'none';
         loginOverlay.classList.add('hidden');
         activateTab('training');
         return;
        } catch (err) {
         if (err.code === 'auth/wrong-password') {
          showLoginPasswordError('The password is not correct.');
          loginPasswordOverlay?.focus();
          return;
         }
         if (err.code === 'auth/user-not-found') {
          switchToRegisterMode(email, password);
          return;
         }
         if (err.code === 'auth/invalid-credential' || err.code === 'auth/invalid-login-credentials') {
          let methods = [];
          try { methods = await auth.fetchSignInMethodsForEmail(email); } catch (_) {}
          const emailExists = Array.isArray(methods) && methods.length > 0;
          if (emailExists) {
           showLoginPasswordError('The password is not correct.');
           loginPasswordOverlay?.focus();
           return;
          }
          switchToRegisterMode(email, password);
          return;
         }
         showLoginPasswordError('Login failed. Please try again.');
         return;
        }
       }
       validateRegisterInputs();
       if (!isValidPassword(password)) return;
       if (password !== passwordConfirmInput.value) return;
       const nickname = nicknameInput.value.trim();
       if (nickname.length < 2 || nickname.length > 80) {
        showLoginPasswordError('Nickname must be between 2 and 80 characters.');
        nicknameInput?.focus();
        return;
       }
       try {
        isRegisteringAccount = true;
        const cred = await auth.createUserWithEmailAndPassword(email, password);
        await db.collection('users').doc(cred.user.uid).set({
         nickname,
         email,
         admin: false,
         createdAt: firebase.firestore.FieldValue.serverTimestamp(),
         updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        await cred.user.sendEmailVerification();
        pendingVerificationEmail = email;
        pendingVerificationPassword = password;
        ignoreNextLoggedOutSync = true;
        await auth.signOut();
        openVerificationNoticeOverlay(email);
       } catch (err) {
        if (err.code === 'auth/email-already-in-use') {
         switchToLoginMode();
         loginEmailOverlay.value = email;
         loginPasswordOverlay.value = '';
         showLoginPasswordError('This email already exists. Please log in or use another email.');
         loginPasswordOverlay?.focus();
        } else {
         alert(err.message);
        }
       } finally {
        isRegisteringAccount = false;
       }
      }

      async function resendVerificationEmail() {
        await authPersistenceReady;
        if (!pendingVerificationEmail || !pendingVerificationPassword) { alert('Please log in with your email and password first so the app can resend the verification email.'); return; }
        try {
          const cred = await auth.signInWithEmailAndPassword(pendingVerificationEmail, pendingVerificationPassword);
          await cred.user.sendEmailVerification();
          await auth.signOut();
          alert('Verification email sent again ✅');
        } catch (err) { alert('Error: ' + err.message); }
      }

      async function logoutCurrentUser() {
        try {
          await auth.signOut();
          resetAuthForm();
          showSuccessMessage('Successfully logged out.');
        } catch (error) { showErrorMessage(`Logout error: ${error.message}`); console.error('Logout error:', error); }
      }

      async function syncUiForAuthenticatedUser(user) {
       clearHomeMessage();
       loginOverlay.classList.add('hidden');
       loginOverlay.style.display = 'none';
       loginOverlay.style.visibility = 'hidden';
       loginOverlay.style.pointerEvents = 'none';
       hideElementForA11y(loginOverlay);
       unlockAppAfterLogin();
        resendVerificationButton.style.display = 'none';
        if (firestorePersistenceResult?.timedOut) {
         userStatusParagraph.textContent = `Logged in as ${user.email || 'your account'}`;
         accountPill.textContent = 'Logged in';
         setAccountStatusUi(true);
         loginHintTraining.style.display='none'; loginHintProgress.style.display='none'; loginHintSets.style.display='none';
         updateContextualActions();
         return;
        }
        try {
          const userRef = db.collection('users').doc(user.uid);
          const snap = await userRef.get();
          await db.runTransaction(async (transaction) => {
            const profileSnapshot = await transaction.get(userRef);
            const profile = buildMissingProfile(profileSnapshot.exists ? profileSnapshot.data() : null, user);
            if (profile) {
              transaction.set(userRef, {
                ...profile,
                createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
              });
            }
          });
        } catch (err) { console.error('User doc creation failed', err); }

        if (auth.currentUser?.uid !== user.uid) return;
        await loadCurrentUserProfile();
        if (auth.currentUser?.uid !== user.uid) return;
        const nickname = currentUserProfile?.nickname || user.email;
        userStatusParagraph.textContent = `Logged in as ${nickname}`;
        accountPill.textContent = 'Logged in';
        setAccountStatusUi(true);
        loginHintTraining.style.display='none'; loginHintProgress.style.display='none'; loginHintSets.style.display='none';
        await loadExercises();
        if (auth.currentUser?.uid !== user.uid) return;
        await refreshWorkoutCache(user.uid);
        if (auth.currentUser?.uid !== user.uid) return;
        refreshAutocompleteLists();
        renderOverallChartAndExercisesList();
        preselectDefaultExerciseAndRender();
        updateContextualActions();
      }
      function syncUiForLoggedOutUser() {
       clearHomeMessage();
       resetAuthForm();
       userStatusParagraph.textContent = 'You are currently logged out.';
       accountPill.textContent = 'Login';
       setAccountStatusUi(false);
       populateAccountForm(null, null);
       syncAccountViewModeFields(null, null);
       forceAccountButtonsToViewMode();
       setAccountEditMode(false);
       loginHintTraining.style.display='block'; loginHintProgress.style.display='block'; loginHintSets.style.display='block';
       clientSideExercisesMap.clear(); cachedAllWorkouts=[]; cachedUserId=null; cachedWorkoutSource='unavailable'; activeExerciseKey=null; currentUserProfile=null;
       exercisesListUl.innerHTML=''; exerciseSearchInput.value=''; progressExerciseSearch.value=''; setsExerciseSearch.value=''; createExerciseSearch.value=''; setsDaySelect.innerHTML='<option value="">-- Select a day --</option>'; createExerciseList.innerHTML=''; progressExerciseList.innerHTML=''; setsExerciseList.innerHTML=''; clearChartsForLoggedOutState();
       closeDrawer();
       closeAccountSheet();
       updateContextualActions();
       if (ignoreNextLoggedOutSync) {
        ignoreNextLoggedOutSync = false;
       }
       openLoginOverlay(pendingVerificationEmail);
       if (showDeletionSuccessAfterLogout) {
        showDeletionSuccessAfterLogout = false;
        openDeletionSuccessOverlay();
       }
      }

      // ============================
      // Event bindings
      // ============================
      menuButton.addEventListener('click', () => drawer.classList.contains('open') ? closeDrawer() : openDrawer());
      closeDrawerBtn.addEventListener('click', closeDrawer);
      overlay.addEventListener('click', closeDrawer);
      setupTabata({ open: (sheet) => { closeDrawer(); openBottomSheet(sheet); }, close: closeBottomSheet });
 menuStartWorkout.addEventListener('click', () => { closeDrawer(); startTrainingModeButton.click(); });
      menuTraining.addEventListener('click', () => { activateTab('training'); closeDrawer(); });
      menuProgress.addEventListener('click', () => { activateTab('progress'); closeDrawer(); });
      menuSets.addEventListener('click', () => { activateTab('sets'); closeDrawer(); });
      menuExerciseLog.addEventListener('click', () => { closeDrawer(); openExerciseLogSheet({ returnToDrawer: true }); });
      menuAccount.addEventListener('click', openAccountSheet);
      menuTutorial?.addEventListener('click', async () => { if (!auth.currentUser) { openLoginOverlay(); return; } closeDrawer(); closeAccountSheet(); closeExerciseLogSheet(); activateTab('training'); await onboarding?.replay(); });
      document.addEventListener('keydown', (event) => {
        const surface = drawer.classList.contains('open')
          ? drawer
          : [...document.querySelectorAll('.modal.open')].at(-1)
            || document.querySelector('.sheet.open')
            || (verificationNoticeOverlay?.classList.contains('open') ? verificationNoticeOverlay.querySelector('.verification-panel') : null)
            || (closeAccountOverlay?.classList.contains('open') ? closeAccountOverlay.querySelector('.close-account-panel') : null)
            || (deletionSuccessOverlay?.classList.contains('open') ? deletionSuccessOverlay.querySelector('.deletion-success-panel') : null)
            || (loginOverlay && !loginOverlay.classList.contains('hidden') ? loginOverlay.querySelector('.login-panel') : null);
        if (!surface) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          if (surface === drawer) { closeDrawer(); return; }
          if (surface === verificationNoticeOverlay?.querySelector('.verification-panel')) { closeVerificationNoticeOverlay(); return; }
          if (surface === closeAccountOverlay?.querySelector('.close-account-panel')) { closeCloseAccountOverlay(); return; }
          if (surface === deletionSuccessOverlay?.querySelector('.deletion-success-panel')) { closeDeletionSuccessOverlay(); return; }
          if (surface === loginOverlay?.querySelector('.login-panel')) return;
          const closeButton = surface.id === 'editWorkoutModal'
            ? editCancelButton
            : surface.querySelector('.modal-close, #createModalClose, .sheet-header button, [data-close]');
          closeButton?.click();
          return;
        }
        if (event.key !== 'Tab') return;
        const focusable = [...surface.querySelectorAll('button:not([disabled]):not([hidden]), a[href], input:not([disabled]):not([hidden]), select:not([disabled]):not([hidden]), textarea:not([disabled]):not([hidden]), [tabindex]:not([tabindex="-1"])')].filter((element) => element.getClientRects().length);
        if (!focusable.length) { event.preventDefault(); surface.focus(); return; }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || !surface.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !surface.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      });

      tabTraining.addEventListener('click', () => activateTab('training'));
      tabProgress.addEventListener('click', () => activateTab('progress'));
      tabSets.addEventListener('click', () => activateTab('sets'));

      sortButton.addEventListener('click', (e) => { e.stopPropagation(); toggleSortMenu(); });
      sortMenu.addEventListener('click', (e) => { const btn = e.target.closest('.sort-item'); if (!btn) return; setSortMode(btn.dataset.sort); toggleSortMenu(false); });
      document.addEventListener('click', (e) => { toggleSortMenu(false); if (!e.target.closest('.exercise-dropdown')) dropdownConfigs.forEach(hideDropdown); });

      closeExerciseLogBtn.addEventListener('click', closeExerciseLogSheet);
      closeAccountSheetBtn.addEventListener('click', closeAccountSheet);
      accountResetPasswordBtn.addEventListener('click', sendPasswordResetForCurrentUser);
      document.getElementById('exportDataButton')?.addEventListener('click', exportCurrentUserData);
      document.getElementById('clearLocalDataButton')?.addEventListener('click', clearLocalDataForCurrentUser);
      accountDeleteBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); closeCurrentAccount(); });
      if (accountEditToggleBtn) accountEditToggleBtn.addEventListener('click', handleAccountEditToggle);
      if (accountSaveEditBtn) accountSaveEditBtn.addEventListener('click', saveCurrentUserProfile);
      if (accountCancelEditBtn) accountCancelEditBtn.addEventListener('click', cancelAccountEditing);
      logoutButton.addEventListener('click', logoutCurrentUser);
      weightUnitSelect?.addEventListener('change', () => localStorage.setItem('gymJournal:weightUnit', weightUnitSelect.value));
      defaultPeriodSelect?.addEventListener('change', () => { localStorage.setItem('gymJournal:defaultPeriod', defaultPeriodSelect.value); activeRangeTraining = defaultPeriodSelect.value; setActiveButtons(rangeFilterDiv, activeRangeTraining); renderOverallChartAndExercisesList(); });
      function syncRestDurationControls() {
        const value = String(getDefaultRestDuration());
        if (restDurationSelect) restDurationSelect.value = value;
        if (trainingRestDurationSelect) trainingRestDurationSelect.value = value;
      }
      [restDurationSelect, trainingRestDurationSelect].forEach((select) => select?.addEventListener('change', () => {
        localStorage.setItem('gymJournal:restDuration', select.value);
        syncRestDurationControls();
      }));
      window.addEventListener('storage', (event) => { if (event.key === 'gymJournal:restDuration' || event.key === null) syncRestDurationControls(); });
      syncRestDurationControls();

      createModalOverlay.addEventListener('click', closeCreateModal);
      createModalClose.addEventListener('click', closeCreateModal);
      createCancelButton.addEventListener('click', closeCreateModal);
      editCancelButton.addEventListener('click', returnToExerciseLog);
      editSaveButton.addEventListener('click', saveEditedWorkout);
      editDeleteButton.addEventListener('click', async () => {
        const uid = auth.currentUser?.uid, id = editWorkoutId;
        if (!uid || !id) return;
        if (!await requestConfirmation({ title: 'Delete workout set?', description: navigator.onLine === false ? 'This set will be removed from this device now. The deletion will be synchronized when connectivity returns.' : 'This set will be removed from workout history. This cannot be undone.', confirmLabel: 'Delete Set', destructive: true })) return;
        const existing = cachedAllWorkouts.find((item) => item.id === id);
        if (!existing) { showErrorMessage('This workout is no longer available in the current history. Refresh history before deleting it.'); return; }
        const operation = { uid, firestoreId: id, source: 'history', operationKind: 'delete', status: 'pending', intent: { expected: workoutRecoverySnapshot(existing) } };
        editDeleteButton.disabled = true; editCancelButton.disabled = true;
        try {
          await workoutStorage.putOperation(operation);
          if (auth.currentUser?.uid !== uid) return;
          if (navigator.onLine === false) {
            cachedAllWorkouts = cachedAllWorkouts.filter((item) => item.id !== id);
            returnToExerciseLog(); renderExerciseLog(); renderOverallChartAndExercisesList();
            showSuccessMessage('Deletion saved locally. Pending sync.');
            return;
          }
          const result = await applyHistoryOperation(uid, operation);
          if (result === 'conflict') throw new Error('This set changed on the server. The deletion was not applied; review the newer history.');
          if (auth.currentUser?.uid !== uid) return;
          cachedAllWorkouts = cachedAllWorkouts.filter((item) => item.id !== id);
          returnToExerciseLog(); renderOverallChartAndExercisesList();
          showSuccessMessage('Deletion confirmed by Firebase.');
          try { await refreshWorkoutCache(uid); renderExerciseLog(); renderOverallChartAndExercisesList(); }
          catch (error) { logWorkoutOperationError('post-delete-refresh', error, 'delete'); }
          if (activeExerciseKey && auth.currentUser?.uid === uid) await syncExerciseAcrossTabs(activeExerciseKey, { forceLatestSets: false, activateProgressTab: false }).catch((error) => logWorkoutOperationError('post-delete-exercise-refresh', error, 'delete'));
        } catch (error) {
          if (auth.currentUser?.uid === uid) showErrorMessage(workoutOperationMessage(error, 'The deletion is retained locally but needs attention before it can sync.'));
        } finally { editDeleteButton.disabled = false; editCancelButton.disabled = false; }
      });

      if (rangeFilterDiv) rangeFilterDiv.addEventListener('click', (e) => { const btn = e.target.closest('.range-btn'); if (!btn) return; activeRangeTraining = btn.dataset.range; setActiveButtons(rangeFilterDiv, activeRangeTraining); renderOverallChartAndExercisesList(); });
      if (progressRangeFilterDiv) progressRangeFilterDiv.addEventListener('click', (e) => { const btn = e.target.closest('.range-btn'); if (!btn) return; activeRangeProgress = btn.dataset.range; setActiveButtons(progressRangeFilterDiv, activeRangeProgress); if (activeExerciseKey) renderProgressChartsForExercise(activeExerciseKey); });
      exerciseSearchInput.addEventListener('input', renderOverallChartAndExercisesList);

      loginOverlayButton.addEventListener('click', loginFromOverlay);
      loginPasswordOverlay.addEventListener('input', validateRegisterInputs);
      passwordConfirmInput.addEventListener('input', validateRegisterInputs);
      registerOverlayButton.addEventListener('click', () => { if (authMode === 'login') switchToRegisterMode(loginEmailOverlay.value, loginPasswordOverlay.value); else switchToLoginMode(); });
      resendVerificationButton.addEventListener('click', resendVerificationEmail);
      if (closeVerificationNoticeBtn) closeVerificationNoticeBtn.addEventListener('click', () => { closeVerificationNoticeOverlay(); });

      if (closeAccountOverlayX) closeAccountOverlayX.addEventListener('click', closeCloseAccountOverlay);
      if (cancelCloseAccountBtn) cancelCloseAccountBtn.addEventListener('click', closeCloseAccountOverlay);
      if (confirmCloseAccountBtn) confirmCloseAccountBtn.addEventListener('click', confirmCloseCurrentAccount);
      if (closeAccountPasswordInput) closeAccountPasswordInput.addEventListener('keydown', async (e) => { if (e.key === 'Enter') { e.preventDefault(); await confirmCloseCurrentAccount(); } if (e.key === 'Escape') { e.preventDefault(); closeCloseAccountOverlay(); } });
      if (closeDeletionSuccessBtn) closeDeletionSuccessBtn.addEventListener('click', closeDeletionSuccessOverlay);
      if (deletionSuccessOkBtn) deletionSuccessOkBtn.addEventListener('click', closeDeletionSuccessOverlay);
      dropdownConfigs.forEach(setupExerciseAutocomplete);

      showProgressChartsButton.addEventListener('click', async () => { if (!activeExerciseKey) { showErrorMessage('Please select a valid exercise from the list.'); return; } await syncExerciseAcrossTabs(activeExerciseKey, { forceLatestSets: true, activateProgressTab: false }); });
      showSetsChartsButton.addEventListener('click', async () => { if (!activeExerciseKey) { showErrorMessage('Please select a valid exercise from the list.'); return; } await renderSetsChartsForExercise(activeExerciseKey, null, true); });
      setsDaySelect.addEventListener('change', async () => { if (!activeExerciseKey || !setsDaySelect.value) return; await renderSetsChartsForExercise(activeExerciseKey, setsDaySelect.value, false); });
      setsLatestButton.addEventListener('click', async () => { if (!activeExerciseKey) return; await renderSetsChartsForExercise(activeExerciseKey, null, true); });
      setsPrevDayButton.addEventListener('click', async () => { if (!activeExerciseKey || !auth.currentUser) return; const allItems = await fetchWorkoutsForExercise(auth.currentUser.uid, activeExerciseKey); const dayKeys = uniqueSortedDayKeys(allItems); const current = setsDaySelect.value; const idx = dayKeys.indexOf(current); if (idx > 0) { const prevKey = dayKeys[idx - 1]; setsDaySelect.value = prevKey; await renderSetsChartsForExercise(activeExerciseKey, prevKey, false); } });
      setsNextDayButton.addEventListener('click', async () => { if (!activeExerciseKey || !auth.currentUser) return; const allItems = await fetchWorkoutsForExercise(auth.currentUser.uid, activeExerciseKey); const dayKeys = uniqueSortedDayKeys(allItems); const current = setsDaySelect.value; const idx = dayKeys.indexOf(current); if (idx >= 0 && idx < dayKeys.length - 1) { const nextKey = dayKeys[idx + 1]; setsDaySelect.value = nextKey; await renderSetsChartsForExercise(activeExerciseKey, nextKey, false); } });

      [createExerciseSearch, createRepetitionsInput, createWeightInput, createRpeInput].forEach((inputEl) => {
        inputEl.addEventListener('keydown', async (e) => { if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; e.preventDefault(); if (hasCreateRequiredValues()) await saveWorkoutEntry(); else { showCreateInlineMessage('Please enter all values before saving.'); showErrorMessage('Please enter all values before saving.'); } });
        inputEl.addEventListener('input', () => { if (hasCreateRequiredValues()) clearCreateInlineMessage(); });
      });
      setTypeSelector.addEventListener('click',e=>{const b=e.target.closest('.set-type-btn');if(b)setCreateType(b.dataset.setType)});
      addAdvancedSetRowButton.addEventListener('click',()=>addAdvancedRow());
      createSaveButton.addEventListener('click', saveWorkoutEntry);
      document.getElementById('discardWorkoutIntentButton').addEventListener('click', async () => {
        const uid = auth.currentUser?.uid;
        if (!uid || workoutsSaving.has(uid)) return;
        try {
          if (!manualWorkoutLock) throw new Error('Close and reopen the workout form before discarding its recovery record.');
          if (!await requestConfirmation({ title: 'Discard workout recovery?', description: 'Check workout history first. A previous save may still reach the server. Discarding this recovery record does not cancel it; entering it again could create duplicates.', confirmLabel: 'Discard Recovery', destructive: true })) return;
          await workoutStorage.deleteDraft(uid, 'manual');
          await openCreateModal();
        } catch (error) { showErrorMessage(error.message); }
      });
      fabCreate.addEventListener('click', openCreateModal);
      fabAddSet.addEventListener('click', async () => {
        if (!trainingMode?.state.active || fabAddSet.disabled) return;
        fabAddSet.disabled = true;
        fabAddSet.setAttribute('aria-busy', 'true');
        fabAddSet.textContent = 'Adding…';
        try {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          if (trainingMode.state.active) {
            trainingMode.addSet();
            renderTrainingMode(trainingMode.state);
          }
        } finally {
          fabAddSet.disabled = false;
          fabAddSet.removeAttribute('aria-busy');
          fabAddSet.textContent = 'Add set';
        }
      });
      fabFinishWorkout.addEventListener('click', async () => {
        if (!trainingMode?.state.active || fabFinishWorkout.disabled) return;
        fabFinishWorkout.disabled = true;
        fabFinishWorkout.textContent = 'Saving…';
        try {
          await trainingMode.finish();
          releaseTrainingLock();
          closeBottomSheet(trainingModeSheet);
          showSuccessMessage('Training session saved.');
        } catch (error) {
          showErrorMessage(workoutOperationMessage(error, 'The training session could not be saved.'));
        } finally {
          fabFinishWorkout.disabled = false;
          fabFinishWorkout.textContent = 'Finish workout';
          updateContextualActions();
        }
      });

      attachSheetSwipeToClose(exerciseLogSheet, closeExerciseLogSheet);
      attachSheetSwipeToClose(accountSheet, closeAccountSheet);

      const featureState = { bodyWeights: [], recordsSort: 'e1rm_desc' };
      let trainingOwner = null;
      auth.onAuthStateChanged(async (user) => {
       if (trainingOwner !== (user?.uid || null)) {
        accountGeneration += 1;
        trainingMode?.reset();
        releaseTrainingLock();
        trainingOwner = user?.uid || null;
        renderRequestIds.progress += 1; renderRequestIds.sets += 1;
        clientSideExercisesMap.clear(); cachedAllWorkouts = []; cachedUserId = null; cachedWorkoutSource = 'unavailable'; activeExerciseKey = null; currentUserProfile = null;
        editWorkoutId = null;
        editWorkoutModal.classList.remove('open'); hideElementForA11y(editWorkoutModal);
        [editExerciseInput, editRepsInput, editWeightInput, editRpeInput, createExerciseSearch, createRepetitionsInput, createWeightInput, createRpeInput, exerciseSearchInput, progressExerciseSearch, setsExerciseSearch].forEach((input) => { input.value = ''; });
        advancedSetRows.innerHTML = ''; trainingSetList.innerHTML = '';
        featureState.bodyWeights = [];
        ['personalRecordsList', 'statisticsMetricGrid', 'statisticsList', 'weightEntriesList', 'exerciseLogList', 'createExerciseList', 'progressExerciseList', 'setsExerciseList'].forEach((id) => { const el = document.getElementById(id); if (el) el.innerHTML = ''; });
        const weightModal = document.getElementById('weightEntryModal'); if (weightModal) { weightModal.classList.remove('open'); weightModal.style.display = 'none'; hideElementForA11y(weightModal); }
        if (chartInstances.weight) chartInstances.weight.bodyWeight = destroyChart(chartInstances.weight.bodyWeight);
        exercisesListUl.innerHTML = '';
        setsDaySelect.innerHTML = '<option value="">-- Select a day --</option>'; clearChartsForLoggedOutState();
        [trainingModeSheet, exerciseLogSheet, accountSheet, document.getElementById('personalRecordsSheet'), document.getElementById('statisticsSheet'), document.getElementById('weightTrackingSheet')].forEach((sheet) => { if (sheet) { sheet.dataset.returnToDrawer = 'false'; closeBottomSheet(sheet); } });
        closeCreateModal({ restoreFocus: false });
        manualWorkoutLock?.(); manualWorkoutLock = null;
       }
       await authPersistenceReady;
       if (auth.currentUser?.uid !== user?.uid) return;
       if (!user) {
        onboarding?.close({ saveDismissal: false });
        syncUiForLoggedOutUser();
        return;
       }
       const persistenceResult = await getFirestorePersistenceResult();
       if (auth.currentUser?.uid !== user.uid) return;
       if (!persistenceResult.enabled && !persistenceResult.timedOut && !persistenceWarningShown) {
        persistenceWarningShown = true;
        showErrorMessage('Firebase cache is temporary on this browser. Offline history may be unavailable.');
       }
       if (user) {
        if (!user.emailVerified) {
         if (isRegisteringAccount) return;
         pendingVerificationEmail = user.email || pendingVerificationEmail;
         if (!verificationNoticeOverlay?.classList.contains('open')) {
          ignoreNextLoggedOutSync = true;
          await auth.signOut();
          openVerificationNoticeOverlay(pendingVerificationEmail);
         }
         return;
        }
        try {
         const migration = await workoutStorage.migrateLegacyUser(user.uid);
         if (migration.fallback) showErrorMessage('IndexedDB is unavailable. Drafts use browser storage and may be cleared by the device; offline recovery is not guaranteed.');
         if (migration.conflicts.length) showErrorMessage('An older workout recovery record was kept unchanged because it differs from local data. Check it before clearing device data.');
         if (navigator.onLine !== false && !persistenceResult.timedOut) {
          const manualIntent = await workoutStorage.getDraft(user.uid, 'manual').catch(() => null);
          if (manualIntent?.phase === 'saving') {
           try { if (await reconcileWorkoutIntent(user.uid, manualIntent)) await workoutStorage.deleteDraft(user.uid, 'manual'); }
           catch { /* Keep uncertain intents until the server can be checked. */ }
          }
         }
        } catch (error) { showErrorMessage(error.message || 'Local workout recovery could not be initialized. Online features remain available.'); }
        if (auth.currentUser?.uid !== user.uid) return;
        await syncUiForAuthenticatedUser(user);
        if (auth.currentUser?.uid !== user.uid) return;
        if (navigator.onLine !== false) processHistoryOperations(user.uid).catch((error) => showErrorMessage(workoutOperationMessage(error, 'A saved workout change still needs attention.')));
        if (onboarding && auth.currentUser?.uid === user.uid) requestAnimationFrame(() => onboarding.start({ source: "automatic", user }));
       }
      });
      setActiveButtons(rangeFilterDiv, activeRangeTraining);
      setActiveButtons(progressRangeFilterDiv, activeRangeProgress);
      hideElementForA11y(drawer);
      hideElementForA11y(accountSheet);
      hideElementForA11y(exerciseLogSheet);
      hideElementForA11y(createModal);
      hideElementForA11y(editWorkoutModal);
      hideElementForA11y(verificationNoticeOverlay);
      if (verificationNoticeOverlay) { verificationNoticeOverlay.classList.remove('open'); verificationNoticeOverlay.style.display = 'none'; verificationNoticeOverlay.style.visibility = 'hidden'; verificationNoticeOverlay.style.pointerEvents = 'none'; }
      hideElementForA11y(closeAccountOverlay);
      if (closeAccountOverlay) { closeAccountOverlay.style.display = 'none'; closeAccountOverlay.style.visibility = 'hidden'; closeAccountOverlay.style.pointerEvents = 'none'; }
      hideElementForA11y(deletionSuccessOverlay);
      if (deletionSuccessOverlay) { deletionSuccessOverlay.style.display = 'none'; deletionSuccessOverlay.style.visibility = 'hidden'; deletionSuccessOverlay.style.pointerEvents = 'none'; }
      hideElementForA11y(loginOverlay);
      if (loginOverlay) { loginOverlay.style.display = 'none'; loginOverlay.style.visibility = 'hidden'; loginOverlay.style.pointerEvents = 'none'; }
      forceAccountButtonsToViewMode();
      setAccountEditMode(false);
      if (auth.currentUser) unlockAppAfterLogin(); else lockAppBehindLoginOverlay();
      clearHomeMessage();


      // ============================
      // Feature update: global helpers and feature wiring
      // ============================
      const featureDom = {
        menuPersonalRecords: document.getElementById('menuPersonalRecords'), menuStatistics: document.getElementById('menuStatistics'), menuWeightTracking: document.getElementById('menuWeightTracking'),
        useLastEntryButton: document.getElementById('useLastEntryButton'), progressValue: document.getElementById('overallProgressValue'), progressDescription: document.getElementById('overallProgressDescription'),
        recordsSheet: document.getElementById('personalRecordsSheet'), closeRecords: document.getElementById('closePersonalRecordsBtn'), recordsSearch: document.getElementById('recordsSearchInput'), recordsSort: document.getElementById('recordsSortSelect'), recordsList: document.getElementById('personalRecordsList'),
        statsSheet: document.getElementById('statisticsSheet'), closeStats: document.getElementById('closeStatisticsBtn'), statsGrid: document.getElementById('statisticsMetricGrid'), statsList: document.getElementById('statisticsList'),
        weightSheet: document.getElementById('weightTrackingSheet'), closeWeight: document.getElementById('closeWeightTrackingBtn'), openWeightEntry: document.getElementById('openWeightEntryButton'), bodyWeightChart: document.getElementById('bodyWeightChart'), weightList: document.getElementById('weightEntriesList'),
        weightModal: document.getElementById('weightEntryModal'), weightModalOverlay: document.getElementById('weightEntryModalOverlay'), weightModalClose: document.getElementById('weightEntryModalClose'), weightDate: document.getElementById('weightEntryDateInput'), weightValue: document.getElementById('weightEntryValueInput'), weightError: document.getElementById('weightEntryValidationMessage'), weightSave: document.getElementById('saveWeightEntryButton'), weightCancel: document.getElementById('cancelWeightEntryButton')
      };
      chartInstances.weight = chartInstances.weight || { bodyWeight: null };
      function fNumber(value, decimals = 0) { const n = Number(value || 0); return isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '—'; }
      function fKg(value, decimals = 1) { const n = Number(value || 0); return isFinite(n) && n > 0 ? `${fNumber(n, decimals)} kg` : '—'; }
      function getLastWorkoutEntry() { return cachedAllWorkouts.length ? cachedAllWorkouts.slice().sort((a,b)=>b.timestamp-a.timestamp)[0] : null; }
      function useLastWorkoutEntry() { const last = getLastWorkoutEntry(); if (!last) { showCreateInlineMessage('No previous entry available yet.'); return; } createExerciseSearch.value = last.exerciseDisplay || getExerciseDisplayNameFromKey(last.exercise) || last.exercise || ''; createRepetitionsInput.value = last.repetitions || ''; createWeightInput.value = last.weight || ''; createRpeInput.value = last.rpe === 0 || last.rpe ? last.rpe : ''; activeExerciseKey = last.exercise || activeExerciseKey; clearCreateInlineMessage(); }
      function getProgressPercent(items) { const map = new Map(); items.forEach(item => { const d=workoutDayKey(item); if (!map.has(d)) map.set(d,{iv:0,sets:0}); const v=map.get(d); v.iv += Number(item.intensityVolume||0); v.sets += 1; }); const days=Array.from(map.keys()).sort(); if (days.length < 2) return null; const first=map.get(days[0]); const last=map.get(days[days.length-1]); const firstAvg=first.sets ? first.iv/first.sets : 0; const lastAvg=last.sets ? last.iv/last.sets : 0; return firstAvg ? ((lastAvg-firstAvg)/firstAvg)*100 : null; }
      function updateFeatureProgress() { if (!featureDom.progressValue) return; const items = auth.currentUser ? filterByRange(cachedAllWorkouts, activeRangeTraining) : []; const progress = getProgressPercent(items); featureDom.progressValue.classList.remove('pos','neg'); if (progress === null || !isFinite(progress)) { featureDom.progressValue.textContent='—'; featureDom.progressDescription.textContent='Add entries on at least two different days to calculate your progress.'; return; } const r=Math.round(progress); featureDom.progressValue.textContent=`${r>0?'+':''}${r}%`; featureDom.progressValue.classList.add(r>=0?'pos':'neg'); featureDom.progressDescription.textContent='Change from your first to your latest training day in the selected range.'; }
      function buildRecordRows() { const map=new Map(); cachedAllWorkouts.forEach(item => { if (!item.exercise) return; const row=map.get(item.exercise) || { key:item.exercise, name:item.exerciseDisplay || getExerciseDisplayNameFromKey(item.exercise), maxWeight:0, maxE1RM:0, lastDate:null }; const w=Number(item.weight||0), e=Number(item.e1RM||0); if (w>row.maxWeight) row.maxWeight=w; if (e>row.maxE1RM) row.maxE1RM=e; if (!row.lastDate || item.timestamp>row.lastDate) row.lastDate=item.timestamp; if (item.exerciseDisplay) row.name=item.exerciseDisplay; map.set(item.exercise,row); }); return Array.from(map.values()).map(r => ({...r, ratio:r.maxE1RM>0?(r.maxWeight/r.maxE1RM)*100:null})); }
      function renderFeatureRecords() { if (!featureDom.recordsList) return; const q=(featureDom.recordsSearch?.value||'').toLowerCase().trim(); let rows=buildRecordRows(); if (q) rows=rows.filter(r => String(r.name||'').toLowerCase().includes(q)); const mode=featureState.recordsSort; rows.sort((a,b)=>{ const an=a.name||'', bn=b.name||''; if(mode==='alpha_asc') return an.localeCompare(bn); if(mode==='alpha_desc') return bn.localeCompare(an); if(mode==='weight_asc') return a.maxWeight-b.maxWeight||an.localeCompare(bn); if(mode==='weight_desc') return b.maxWeight-a.maxWeight||an.localeCompare(bn); if(mode==='e1rm_asc') return a.maxE1RM-b.maxE1RM||an.localeCompare(bn); return b.maxE1RM-a.maxE1RM||an.localeCompare(bn); }); featureDom.recordsList.innerHTML=''; if(!rows.length){ featureDom.recordsList.innerHTML='<li class="record-row"><div class="record-main"><div class="record-name">No records found.</div><div class="record-meta">Create workout entries to see personal records.</div></div></li>'; return;} rows.forEach(r=>{ const li=document.createElement('li'); li.className='record-row'; const ratio=r.ratio===null?'—':`${Math.round(r.ratio)}%`; li.innerHTML=`<div class="record-main"><div class="record-name">${r.name||r.key}</div><div class="record-meta">Latest entry: ${r.lastDate?formatDayKeyDE(getLocalDayKey(r.lastDate)):'—'}</div></div><div class="record-values"><div class="record-value-block"><span class="record-value-label">Weight</span><span class="record-value-number">${fKg(r.maxWeight,1)}</span></div><div class="record-value-block"><span class="record-value-label">e1RM</span><span class="record-value-number">${fKg(r.maxE1RM,1)}</span></div><div class="record-value-block"><span class="record-value-label">Ratio</span><span class="record-value-number">${ratio}</span></div></div>`; featureDom.recordsList.appendChild(li); }); }
      function renderFeatureStats() { if (!featureDom.statsGrid || !featureDom.statsList) return; const sets=cachedAllWorkouts.length; const exercises=new Set(cachedAllWorkouts.map(i=>i.exercise).filter(Boolean)).size; const volume=cachedAllWorkouts.reduce((s,i)=>s+Number(i.weight||0)*Number(i.repetitions||0),0); const reps=cachedAllWorkouts.reduce((s,i)=>s+Number(i.repetitions||0),0); const days=uniqueSortedDayKeys(cachedAllWorkouts).length; const maxW=cachedAllWorkouts.reduce((m,i)=>Math.max(m,Number(i.weight||0)),0); const maxE=cachedAllWorkouts.reduce((m,i)=>Math.max(m,Number(i.e1RM||0)),0); featureDom.statsGrid.innerHTML=`<div class="metric-card"><div class="metric-label">Sets</div><div class="metric-value">${fNumber(sets)}</div><div class="metric-subtext">Saved workout entries</div></div><div class="metric-card"><div class="metric-label">Exercises</div><div class="metric-value">${fNumber(exercises)}</div><div class="metric-subtext">Unique exercises</div></div><div class="metric-card"><div class="metric-label">Training Days</div><div class="metric-value">${fNumber(days)}</div><div class="metric-subtext">Days with entries</div></div>`; const data=[['Total Volume',`${fNumber(volume)} kg`,'Weight multiplied by repetitions across all entries.'],['Total Repetitions',fNumber(reps),'Sum of all repetitions.'],['Highest Weight',fKg(maxW,1),'Highest actual weight used in any entry.'],['Highest e1RM',fKg(maxE,1),'Highest estimated one-rep max across all entries.']]; featureDom.statsList.innerHTML=''; data.forEach(([n,v,m])=>{ const li=document.createElement('li'); li.className='stats-row'; li.innerHTML=`<div class="stats-main"><div class="stats-name">${n}</div><div class="stats-meta">${m}</div></div><div class="record-value-number">${v}</div>`; featureDom.statsList.appendChild(li); }); }
      function showWeightMessage(msg){ if(!featureDom.weightError) return; featureDom.weightError.textContent=msg||''; featureDom.weightError.style.display=msg?'block':'none'; }
      async function loadFeatureBodyWeights(userId=auth.currentUser?.uid){ featureState.bodyWeights=[]; if(!userId) return; const snap=await db.collection('users').doc(userId).collection('bodyWeights').orderBy('timestamp','asc').get(); if(auth.currentUser?.uid !== userId) return; snap.forEach(doc=>{ const d=doc.data(); const ts=tsToDate(d.timestamp); if(ts instanceof Date && !isNaN(ts)) featureState.bodyWeights.push({id:doc.id, dayKey:d.dayKey||getLocalDayKey(ts), weight:Number(d.weight||0), timestamp:ts}); }); }
      function renderFeatureWeight(){ if(!featureDom.bodyWeightChart || !featureDom.weightList) return; chartInstances.weight.bodyWeight=destroyChart(chartInstances.weight.bodyWeight); destroyChartByCanvas(featureDom.bodyWeightChart); const rows=featureState.bodyWeights.slice().sort((a,b)=>a.timestamp-b.timestamp);


      if(rows.length){

        const values = rows.map(r => Number(r.weight || 0));

        const minWeight = Math.min(...values);
        const maxWeight = Math.max(...values);

        const range = Math.max(maxWeight - minWeight, 2);

        createManagedChart(
          'weight',
          'bodyWeight',
          featureDom.bodyWeightChart,
          rows.map(r => formatDayKeyDE(r.dayKey)),
          values,
          'Body Weight',
          'kg',
          false,
          {
            label: (ctx) => `Weight: ${Number(ctx.parsed.y || 0).toFixed(1)} kg`
          }
        );

        const chart = chartInstances.weight.bodyWeight;

        if(chart){
          chart.options.scales.y.min =
            Math.floor(minWeight - range * 0.25);

          chart.options.scales.y.max =
            Math.ceil(maxWeight + range * 0.25);

          chart.update();
        }
      }


      featureDom.weightList.innerHTML=''; if(!rows.length){ featureDom.weightList.innerHTML='<li class="weight-row"><div class="weight-main"><div class="weight-date">No weight entries yet.</div><div class="weight-meta">Use Enter Weight to add your first entry.</div></div></li>'; return;} rows.slice().reverse().forEach(r=>{ const li=document.createElement('li'); li.className='weight-row'; li.innerHTML=`<div class="weight-main"><div class="weight-date">${formatDayKeyDE(r.dayKey)}</div><div class="weight-meta">Body weight entry</div></div><div class="record-value-number">${fKg(r.weight,1)}</div>`; featureDom.weightList.appendChild(li); }); }
      function openFeatureWeightModal(){ if(!auth.currentUser){ openLoginOverlay(); return; } modalReturnFocus.set(featureDom.weightModal, document.activeElement); showWeightMessage(''); featureDom.weightDate.value=getLocalDayKey(new Date()); featureDom.weightValue.value=''; featureDom.weightModal.classList.add('open'); featureDom.weightModal.style.display='block'; featureDom.weightModal.style.visibility='visible'; featureDom.weightModal.style.pointerEvents='auto'; featureDom.weightModal.style.zIndex='3600'; showElementForA11y(featureDom.weightModal); setTimeout(()=>featureDom.weightValue?.focus(),50); }
      function closeFeatureWeightModal(){ const wasOpen=featureDom.weightModal.classList.contains('open'); const target=modalReturnFocus.get(featureDom.weightModal); blurActiveElement(); featureDom.weightModal.classList.remove('open'); featureDom.weightModal.style.display='none'; featureDom.weightModal.style.visibility='hidden'; featureDom.weightModal.style.pointerEvents='none'; hideElementForA11y(featureDom.weightModal); showWeightMessage(''); if(wasOpen) requestAnimationFrame(()=> (target?.isConnected && !target.closest('[inert]') && target.getClientRects().length ? target : menuButton).focus()); }
      async function saveFeatureWeight(){ const user=auth.currentUser; if(!user){ openLoginOverlay(); return; } const weight=Number(featureDom.weightValue.value); if(!isFinite(weight)||weight<=0){showWeightMessage('Please enter a valid weight.'); return;} const date=new Date(`${featureDom.weightDate.value||getLocalDayKey(new Date())}T12:00:00`); const dayKey=getLocalDayKey(date); try{ await db.collection('users').doc(user.uid).collection('bodyWeights').doc(dayKey).set({weight,dayKey,timestamp:firebase.firestore.Timestamp.fromDate(date),updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true}); await loadFeatureBodyWeights(user.uid); closeFeatureWeightModal(); renderFeatureWeight(); }catch(e){ console.error('Save body weight error:',e); showWeightMessage(`Could not save weight: ${e.message}`); } }
      function openFeatureSheet(sheet, renderFn){ closeDrawer(); openBottomSheet(sheet,{returnToDrawer:false}); if(renderFn) renderFn(); }
      const originalRenderOverallChartAndExercisesList = renderOverallChartAndExercisesList;
      renderOverallChartAndExercisesList = function(){ originalRenderOverallChartAndExercisesList(); updateFeatureProgress(); };
      const originalSyncUiForAuthenticatedUser = syncUiForAuthenticatedUser;
      syncUiForAuthenticatedUser = async function(user){ await originalSyncUiForAuthenticatedUser(user); if(auth.currentUser?.uid !== user.uid) return; await loadFeatureBodyWeights(user.uid); if(auth.currentUser?.uid !== user.uid) return; updateFeatureProgress(); renderFeatureWeight(); };
      const originalSyncUiForLoggedOutUser = syncUiForLoggedOutUser;
      syncUiForLoggedOutUser = function(){ originalSyncUiForLoggedOutUser(); featureState.bodyWeights=[]; updateFeatureProgress(); renderFeatureWeight(); };
      featureDom.useLastEntryButton?.addEventListener('click', useLastWorkoutEntry);
      featureDom.menuPersonalRecords?.addEventListener('click',()=>openFeatureSheet(featureDom.recordsSheet,renderFeatureRecords));
      featureDom.menuStatistics?.addEventListener('click',()=>openFeatureSheet(featureDom.statsSheet,renderFeatureStats));
      featureDom.menuWeightTracking?.addEventListener('click',()=>openFeatureSheet(featureDom.weightSheet,renderFeatureWeight));
      featureDom.closeRecords?.addEventListener('click',()=>closeBottomSheet(featureDom.recordsSheet));
      featureDom.closeStats?.addEventListener('click',()=>closeBottomSheet(featureDom.statsSheet));
      featureDom.closeWeight?.addEventListener('click',()=>closeBottomSheet(featureDom.weightSheet));
      featureDom.recordsSearch?.addEventListener('input', renderFeatureRecords);
      featureDom.recordsSort?.addEventListener('change',()=>{ featureState.recordsSort=featureDom.recordsSort.value; renderFeatureRecords(); });
      featureDom.openWeightEntry?.addEventListener('click', openFeatureWeightModal);
      featureDom.weightModalOverlay?.addEventListener('click', closeFeatureWeightModal);
      featureDom.weightModalClose?.addEventListener('click', closeFeatureWeightModal);
      featureDom.weightCancel?.addEventListener('click', closeFeatureWeightModal);
      featureDom.weightSave?.addEventListener('click', saveFeatureWeight);
      [featureDom.weightDate, featureDom.weightValue].forEach(el=>el?.addEventListener('keydown',async(e)=>{ if(e.key==='Enter'){e.preventDefault(); await saveFeatureWeight();} if(e.key==='Escape'){e.preventDefault(); closeFeatureWeightModal();} }));
      [ [featureDom.recordsSheet,()=>closeBottomSheet(featureDom.recordsSheet)], [featureDom.statsSheet,()=>closeBottomSheet(featureDom.statsSheet)], [featureDom.weightSheet,()=>closeBottomSheet(featureDom.weightSheet)] ].forEach(([sheet,fn])=>{ if(sheet) attachSheetSwipeToClose(sheet,fn); });
      [featureDom.recordsSheet,featureDom.statsSheet,featureDom.weightSheet,featureDom.weightModal].forEach(el=>hideElementForA11y(el));
      if (featureDom.weightModal) { featureDom.weightModal.classList.remove('open'); featureDom.weightModal.style.display='none'; featureDom.weightModal.style.visibility='hidden'; featureDom.weightModal.style.pointerEvents='none'; }
      updateFeatureProgress();

      const onboarding = createOnboarding({
       auth,
       navigation: async (destination) => {
        closeDrawer();
        if (destination === 'home') activateTab('training');
        if (destination === 'progress') activateTab('progress');
        if (destination === 'sets') activateTab('sets');
        if (destination === 'progress' && activeExerciseKey) await renderProgressChartsForExercise(activeExerciseKey);
        if (destination === 'sets' && activeExerciseKey) await renderSetsChartsForExercise(activeExerciseKey, null, true);
       },
       closeTransientUi: () => {
        closeDrawer(); closeAccountSheet(); closeExerciseLogSheet();
        closeBottomSheet(featureDom.recordsSheet); closeBottomSheet(featureDom.statsSheet); closeBottomSheet(featureDom.weightSheet);
        closeFeatureWeightModal();
       },
       openCreate: () => { openCreateModal(); },
       closeCreate: closeCreateModal,
       openWeight: async () => {
        if (!auth.currentUser) return;
        await loadFeatureBodyWeights(auth.currentUser.uid);
        openFeatureSheet(featureDom.weightSheet, renderFeatureWeight);
       },
       closeWeight: () => closeBottomSheet(featureDom.weightSheet)
      });

      trainingMode = createTrainingMode({ db, auth, storage: workoutStorage, getExercises: () => clientSideExercisesMap, getPreviousSession: () => [], calculateMetrics: calculateWorkoutMetrics, prepareSet: prepareTrainingSet, saveSet: saveTrainingSet, reconcileSet: reconcileTrainingSet, onChange: updateTrainingStatus, onError: (error) => showErrorMessage(workoutOperationMessage(error, 'Training could not be saved.')) });
      window.addEventListener('online', () => {
       updateTrainingStatus(trainingMode?.state);
       const uid = auth.currentUser?.uid;
       if (uid) processHistoryOperations(uid).catch((error) => showErrorMessage(workoutOperationMessage(error, 'A saved workout change still needs attention.')));
       if (trainingMode?.state.sets.length) trainingMode.flush().catch((error) => showErrorMessage(workoutOperationMessage(error, 'Workout synchronization is still pending.')));
      });
      window.addEventListener('offline', () => updateTrainingStatus(trainingMode?.state));

      function getMyGymJournalLocalStorageKeys(uid) {
       return ['gymJournal:weightUnit','gymJournal:defaultPeriod','gymJournal:restDuration',`gymJournal:trainingDraft:${uid}`,`gymJournal:workoutIntent:${uid}`,`gymJournal:onboardingCompleted:${uid}`];
      }
      async function clearMyGymJournalLocalData(uid) {
        await workoutStorage.clearUserData(uid);
        getMyGymJournalLocalStorageKeys(uid).forEach((key) => localStorage.removeItem(key));
      }
      function toPortableValue(value) {
       if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
       if (Array.isArray(value)) return value.map(toPortableValue);
       if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toPortableValue(item)]));
       return value;
      }
      async function exportCurrentUserData() {
       const user = auth.currentUser;
       if (!user) { showErrorMessage('Please log in first.'); return; }
       try {
        const [profileSnap, workoutsSnap, exercisesSnap, bodyWeightsSnap, trainingDraft, manualIntent, localOperations] = await Promise.all([
         db.collection('users').doc(user.uid).get(),
         db.collection('workouts').where('userId', '==', user.uid).get(),
         db.collection('users').doc(user.uid).collection('exercises').get(),
         db.collection('users').doc(user.uid).collection('bodyWeights').get(),
         workoutStorage.getDraft(user.uid, 'training'),
         workoutStorage.getDraft(user.uid, 'manual'),
         workoutStorage.listOperations(user.uid),
        ]);
        const data = { schemaVersion: 2, exportedAt: new Date().toISOString(), firestoreSource: workoutsSnap.metadata?.fromCache ? 'cache' : 'server', profile: toPortableValue(profileSnap.data() || {}), workouts: workoutsSnap.docs.map((doc) => ({ id: doc.id, pendingSync: Boolean(doc.metadata?.hasPendingWrites), ...toPortableValue(doc.data()) })), exercises: exercisesSnap.docs.map((doc) => ({ id: doc.id, ...toPortableValue(doc.data()) })), bodyWeights: bodyWeightsSnap.docs.map((doc) => ({ id: doc.id, ...toPortableValue(doc.data()) })), localRecovery: toPortableValue({ trainingDraft, manualIntent, operations: localOperations, legacyRecords: Object.fromEntries([`gymJournal:trainingDraft:${user.uid}`,`gymJournal:workoutIntent:${user.uid}`].map((key) => [key, localStorage.getItem(key)])) }), localPreferences: Object.fromEntries(['gymJournal:weightUnit','gymJournal:defaultPeriod','gymJournal:restDuration',`gymJournal:onboardingCompleted:${user.uid}`].map((key) => [key, localStorage.getItem(key)])) };
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `mygymjournal-data-${new Date().toISOString().slice(0,10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0); showSuccessMessage('Your data export was downloaded.');
       } catch (error) { console.error('[privacy] export failed', error?.code || 'unknown'); showErrorMessage('Could not export your data. Please try again.'); }
      }
      let clearLocalDataConfirmationPending = false;
      async function clearLocalDataForCurrentUser() {
       const uid = auth.currentUser?.uid; if (!uid || clearLocalDataConfirmationPending) return;
       clearLocalDataConfirmationPending = true;
       let release;
       try {
        release = await acquireWorkoutLock(uid);
        if (auth.currentUser?.uid !== uid) return;
        const operations = await workoutStorage.listOperations(uid);
        const unresolved = operations.filter((operation) => operation.status !== 'confirmed').length;
        const description = `This clears drafts and preferences from this device only. Firebase account data and saved workout history will not be deleted.\n\nUnsynchronized workout operations: ${unresolved}. ${unresolved ? `${unresolved} operation(s) are not confirmed in Firebase and will be removed. A pending server write may still complete after local data is cleared.` : 'Any unconfirmed workout drafts will be removed.'}\n\nThis local data deletion cannot be undone.`;
        if (await requestConfirmation({ title: 'Clear local data?', description, confirmLabel: 'Clear Local Data', destructive: true })) {
          trainingMode?.reset();
          await clearMyGymJournalLocalData(uid);
          syncRestDurationControls(); openAccountSheet(); showSuccessMessage('Local MyGymJournal data cleared.');
        }
       } catch (error) { showErrorMessage(error.message); } finally { release?.(); clearLocalDataConfirmationPending = false; }
      }

      // Override account deletion cleanup to include body weight entries as well.
      async function deleteUserOwnedData(uid) {
       const workoutsSnap = await db.collection('workouts').where('userId', '==', uid).get();
       for (const doc of workoutsSnap.docs) {
        await doc.ref.delete();
       }
       const exercisesSnap = await db.collection('users').doc(uid).collection('exercises').get();
       for (const doc of exercisesSnap.docs) {
        await doc.ref.delete();
       }
       const bodyWeightsSnap = await db.collection('users').doc(uid).collection('bodyWeights').get();
       for (const doc of bodyWeightsSnap.docs) {
        await doc.ref.delete();
       }
       await db.collection('users').doc(uid).delete();
      }
