import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { 
  getDatabase, 
  ref, 
  push, 
  set, 
  remove, 
  onValue, 
  query, 
  orderByChild, 
  update, 
  get,
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

// ==========================================
// 1. FIREBASE 구성 설정
// ==========================================
// 사용자의 Firebase 프로젝트 정보를 여기에 입력해 주세요.
// 정보가 입력되지 않았을 경우, UI 상에 가이드 메시지가 표시됩니다.
const firebaseConfig = {
  apiKey: "AIzaSyB7aEamXxuIs4jEYibTs14_fgQhuXPPg6o",
  authDomain: "ooooo-a9f22.firebaseapp.com",
  databaseURL: "https://ooooo-a9f22-default-rtdb.firebaseio.com",
  projectId: "ooooo-a9f22",
  storageBucket: "ooooo-a9f22.firebasestorage.app",
  messagingSenderId: "159861961132",
  appId: "1:159861961132:web:848078014a1eb799850a09",
  measurementId: "G-QXXZWMC2ML"
};

// 기본 데모 여부 확인
const isDemoConfig = firebaseConfig.apiKey === "YOUR_API_KEY" || firebaseConfig.databaseURL.includes("YOUR_PROJECT_ID");

// ==========================================
// 2. 고유 사용자 ID(userId) 관리
// ==========================================
function getOrCreateUserId() {
  let userId = localStorage.getItem("clipboard_saver_userId");
  if (!userId) {
    // 16자리의 랜덤 영숫자 생성
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let randomStr = "";
    for (let i = 0; i < 16; i++) {
      randomStr += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    userId = `user_${randomStr}`;
    localStorage.setItem("clipboard_saver_userId", userId);
  }
  return userId;
}

const userId = getOrCreateUserId();
console.log(`[Clipboard Saver] User ID: ${userId}`);

// ==========================================
// 3. DOM 요소 참조
// ==========================================
const connectionStatusEl = document.getElementById("connection-status");
const clipInputEl = document.getElementById("clip-input");
const clipsListEl = document.getElementById("clips-list");
const clipCounterEl = document.getElementById("clip-counter");
const loadingStateEl = document.getElementById("loading-state");

// 데스크톱 커스텀 컨텍스트 메뉴
const contextMenuEl = document.getElementById("custom-context-menu");
const menuDeleteBtn = document.getElementById("menu-delete-btn");

// 모바일 액션 시트
const mobileOverlayEl = document.getElementById("mobile-action-sheet-overlay");
const mobileActionSheetEl = document.getElementById("mobile-action-sheet");
const actionSheetPreviewEl = document.getElementById("action-sheet-preview");
const sheetCopyBtn = document.getElementById("sheet-copy-btn");
const sheetDeleteBtn = document.getElementById("sheet-delete-btn");
const sheetCancelBtn = document.getElementById("sheet-cancel-btn");

let selectedClipId = null;
let selectedClipText = "";
let lastClipText = ""; // 중복 방지용 마지막 텍스트 저장

// ==========================================
// 4. Firebase 앱 초기화 및 데이터 연동
// ==========================================
let db;

if (isDemoConfig) {
  // 데모 설정 시 안내 출력 및 로딩 제거
  showFirebaseSetupRequired();
  updateStatus(false, "설정 필요");
} else {
  try {
    const app = initializeApp(firebaseConfig);
    db = getDatabase(app);
    initApp();
  } catch (error) {
    console.error("Firebase 초기화 중 에러가 발생했습니다.", error);
    updateStatus(false, "연동 에러");
    clipsListEl.innerHTML = `<div class="empty-state"><span class="empty-icon">⚠️</span><p>Firebase 초기화 실패</p><p class="empty-sub">app.js 설정 정보를 확인하세요.</p></div>`;
  }
}

// ==========================================
// 5. 핵심 앱 비즈니스 로직
// ==========================================

function initApp() {
  // 실시간 연결 상태 감지
  const connectedRef = ref(db, ".info/connected");
  onValue(connectedRef, (snap) => {
    if (snap.val() === true) {
      updateStatus(true, "연결됨");
    } else {
      updateStatus(false, "연결 끊김");
    }
  });

  // 복사 기록 실시간 구독 (최근 20개)
  const clipsRef = ref(db, `users/${userId}/clips`);
  const clipsQuery = query(clipsRef, orderByChild("createdAt"));

  onValue(clipsQuery, (snapshot) => {
    // 로딩 숨김
    if (loadingStateEl) loadingStateEl.style.display = "none";
    
    if (!snapshot.exists()) {
      clipsListEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">📋</span>
          <p>저장된 클립보드 기록이 없습니다.</p>
          <p class="empty-sub">글을 입력하거나 화면에 붙여넣어 보세요!</p>
        </div>
      `;
      clipCounterEl.textContent = "0/20";
      lastClipText = "";
      return;
    }

    const clipsData = [];
    snapshot.forEach((childSnapshot) => {
      clipsData.push({
        id: childSnapshot.key,
        ...childSnapshot.val()
      });
    });

    // 20개 초과 시 FIFO 삭제 처리
    if (clipsData.length > 20) {
      // 시간순(createdAt)으로 자동 정렬되어 있음
      const excessCount = clipsData.length - 20;
      const deletePromises = [];
      const updates = {};
      
      for (let i = 0; i < excessCount; i++) {
        const keyToDelete = clipsData[i].id;
        updates[`users/${userId}/clips/${keyToDelete}`] = null;
      }
      
      update(ref(db), updates)
        .then(() => console.log(`[FIFO] ${excessCount}개의 오래된 기록 자동 삭제 완료.`))
        .catch(err => console.error("[FIFO] 오래된 기록 삭제 실패:", err));
      
      // 화면에는 20개만 렌더링하도록 슬라이싱
      clipsData.splice(0, excessCount);
    }

    // 최신순 정렬 (역순)
    clipsData.reverse();

    // 마지막 텍스트 정보 업데이트 (중복 저장 방지용)
    if (clipsData.length > 0) {
      lastClipText = clipsData[0].text;
    }

    // 카운터 갱신
    clipCounterEl.textContent = `${clipsData.length}/20`;

    // 카드 목록 렌더링
    renderClips(clipsData);
  });

  // 붙여넣기 및 입력 이벤트 리스너 바인딩
  setupEventListeners();
}

// 클립 카드 렌더링
function renderClips(clips) {
  clipsListEl.innerHTML = "";
  
  clips.forEach((clip) => {
    const card = document.createElement("div");
    card.className = "clip-card";
    card.dataset.id = clip.id;
    card.dataset.text = clip.text;
    
    // 시간 포맷 (오전/오후 HH:MM:SS)
    const date = new Date(clip.createdAt);
    const timeString = isNaN(date.getTime()) ? "방금 전" : formatTime(date);

    card.innerHTML = `
      <div class="clip-text">${escapeHtml(clip.text)}</div>
      <div class="clip-footer">
        <span class="clip-time">${timeString}</span>
        <button class="copy-button" title="다시 복사">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="copy-icon">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
        </button>
      </div>
    `;

    // 카드 개별 이벤트 바인딩
    setupCardEvents(card, clip.id, clip.text);
    clipsListEl.appendChild(card);
  });
}

// ==========================================
// 6. 데이터베이스 작업 함수
// ==========================================

// 신규 텍스트 저장
function saveClip(text) {
  if (!db) return;
  const trimmedText = text.trim();
  if (!trimmedText) return;

  // 바로 직전에 저장한 텍스트와 정확히 동일하면 중복 저장 안함
  if (trimmedText === lastClipText) {
    console.log("[Clipboard Saver] 마지막 기록과 동일하여 저장을 스킵합니다.");
    return;
  }

  const clipsRef = ref(db, `users/${userId}/clips`);
  const newClipRef = push(clipsRef);
  
  set(newClipRef, {
    text: trimmedText,
    createdAt: serverTimestamp()
  }).catch((err) => {
    console.error("클립 저장 실패:", err);
  });
}

// 개별 텍스트 삭제
function deleteClip(clipId) {
  if (!db || !clipId) return;
  
  const clipRef = ref(db, `users/${userId}/clips/${clipId}`);
  remove(clipRef)
    .then(() => {
      console.log(`[Clipboard Saver] 기록 삭제 완료: ${clipId}`);
      hideContextMenu();
      hideMobileActionSheet();
    })
    .catch((err) => {
      console.error("기록 삭제 실패:", err);
    });
}

// ==========================================
// 7. 이벤트 핸들러 및 바인딩
// ==========================================

function setupEventListeners() {
  // 전역 붙여넣기 감지 (Ctrl+V)
  window.addEventListener("paste", (e) => {
    // 현재 입력창에 포커스가 잡혀있으면 브라우저 기본 붙여넣기를 따름
    if (document.activeElement === clipInputEl) {
      return;
    }

    const pastedText = e.clipboardData.getData("text");
    if (pastedText && pastedText.trim()) {
      saveClip(pastedText);
    }
  });

  // 입력창에 직접 붙여넣었을 때 (즉시 저장 후 비우기)
  clipInputEl.addEventListener("paste", (e) => {
    const pastedText = e.clipboardData.getData("text");
    if (pastedText && pastedText.trim()) {
      e.preventDefault();
      saveClip(pastedText);
      clipInputEl.value = "";
    }
  });

  // 입력창 키보드 입력 핸들링
  // 엔터 입력 시 즉시 저장하고 입력창 비우기 (Shift+Enter는 줄바꿈 허용)
  clipInputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const text = clipInputEl.value;
      if (text.trim()) {
        saveClip(text);
        clipInputEl.value = "";
      }
    }
  });

  // 입력창 포커스 아웃되거나 입력 후 대기 시 자동 저장 처리 (Debounce 적용)
  let debounceTimeout;
  clipInputEl.addEventListener("input", () => {
    clearTimeout(debounceTimeout);
    debounceTimeout = setTimeout(() => {
      const text = clipInputEl.value;
      if (text.trim()) {
        saveClip(text);
        clipInputEl.value = "";
      }
    }, 1200); // 1.2초 동안 타이핑 중단 시 자동 저장
  });

  // 컨텍스트 메뉴 클릭 이벤트
  menuDeleteBtn.addEventListener("click", () => {
    if (selectedClipId) {
      deleteClip(selectedClipId);
    }
  });

  // 빈 화면 클릭 시 커스텀 메뉴 닫기
  window.addEventListener("click", () => {
    hideContextMenu();
  });

  window.addEventListener("scroll", () => {
    hideContextMenu();
  });

  // 모바일 액션 시트 이벤트
  sheetCancelBtn.addEventListener("click", hideMobileActionSheet);
  mobileOverlayEl.addEventListener("click", (e) => {
    if (e.target === mobileOverlayEl) hideMobileActionSheet();
  });

  sheetCopyBtn.addEventListener("click", () => {
    if (selectedClipText) {
      copyToClipboard(selectedClipText, sheetCopyBtn);
      setTimeout(hideMobileActionSheet, 800);
    }
  });

  sheetDeleteBtn.addEventListener("click", () => {
    if (selectedClipId) {
      deleteClip(selectedClipId);
    }
  });
}

// 개별 카드 이벤트 설정
function setupCardEvents(card, id, text) {
  // 1. 클릭 시 자동 복사
  card.addEventListener("click", (e) => {
    // 만약 우클릭 메뉴가 열린 상태였다면 닫기만 함
    if (contextMenuEl.style.display === "block") {
      hideContextMenu();
      return;
    }

    // 복사 버튼 클릭이거나 카드 본체 클릭 시 복사 진행
    const isCopyBtn = e.target.closest(".copy-button");
    const targetBtn = card.querySelector(".copy-button");
    
    if (isCopyBtn || e.target === card || e.target.className === "clip-text" || e.target.className === "clip-footer" || e.target.className === "clip-time") {
      copyToClipboard(text, targetBtn);
    }
  });

  // 2. 데스크톱 우클릭 (컨텍스트 메뉴) 삭제
  card.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    selectedClipId = id;
    selectedClipText = text;
    showContextMenu(e.clientX, e.clientY);
  });

  // 3. 모바일 롱프레스(Long Press) 감지
  let pressTimer;
  const startPress = () => {
    pressTimer = setTimeout(() => {
      selectedClipId = id;
      selectedClipText = text;
      showMobileActionSheet(text);
    }, 600); // 600ms 길게 누르기
  };

  const endPress = () => {
    clearTimeout(pressTimer);
  };

  card.addEventListener("touchstart", startPress, { passive: true });
  card.addEventListener("touchend", endPress, { passive: true });
  card.addEventListener("touchmove", endPress, { passive: true });
  card.addEventListener("touchcancel", endPress, { passive: true });
}

// ==========================================
// 8. 보조 UI 제어 함수
// ==========================================

// 상태 표시 업데이트
function updateStatus(isOnline, text) {
  connectionStatusEl.className = `connection-status ${isOnline ? 'online' : 'offline'}`;
  connectionStatusEl.querySelector(".status-text").textContent = text;
}

// 클립보드 복사 실행 및 피드백 제공
function copyToClipboard(text, buttonEl) {
  navigator.clipboard.writeText(text)
    .then(() => {
      console.log("[Clipboard Saver] 클립보드 복사 완료.");
      
      // 복사 피드백 애니메이션 및 아이콘 전환
      if (buttonEl) {
        buttonEl.classList.add("success");
        const originalSvg = buttonEl.innerHTML;
        buttonEl.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        `;
        
        setTimeout(() => {
          buttonEl.classList.remove("success");
          buttonEl.innerHTML = originalSvg;
        }, 1500);
      }
    })
    .catch((err) => {
      console.error("클립보드 복사 실패:", err);
    });
}

// 데스크톱 커스텀 컨텍스트 메뉴 표시
function showContextMenu(x, y) {
  contextMenuEl.style.left = `${x}px`;
  contextMenuEl.style.top = `${y}px`;
  contextMenuEl.style.display = "block";
}

function hideContextMenu() {
  contextMenuEl.style.display = "none";
}

// 모바일 액션 시트 표시
function showMobileActionSheet(text) {
  actionSheetPreviewEl.textContent = text;
  mobileOverlayEl.style.display = "flex";
  
  // 강제 리플로우를 일으켜 CSS 트랜지션이 작동하도록 유도
  mobileOverlayEl.offsetHeight;
  mobileOverlayEl.classList.add("active");
}

function hideMobileActionSheet() {
  mobileOverlayEl.classList.remove("active");
  setTimeout(() => {
    mobileOverlayEl.style.display = "none";
  }, 250); // 트랜지션 애니메이션 시간 대기
}

// 시간 문자열 포맷
function formatTime(date) {
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  const ampm = hours >= 12 ? "오후" : "오전";
  
  hours = hours % 12;
  hours = hours ? hours : 12; // 0시는 12시로 표시
  
  return `${ampm} ${hours}:${minutes}:${seconds}`;
}

// HTML 이스케이프 (보안 처리)
function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Firebase 설정이 누락되었을 때의 UI 가이드
function showFirebaseSetupRequired() {
  if (loadingStateEl) loadingStateEl.style.display = "none";
  clipsListEl.innerHTML = `
    <div class="empty-state" style="border-color: var(--accent-color); padding: 40px 16px;">
      <span class="empty-icon">🔧</span>
      <p style="color: var(--text-primary); font-weight: 600; margin-bottom: 6px;">Firebase Realtime Database 연동 설정 필요</p>
      <p class="empty-sub" style="line-height: 1.6; text-align: left; background: var(--bg-color); padding: 12px; border-radius: 8px;">
        앱이 정상 작동하려면 Firebase 설정이 완료되어야 합니다.<br><br>
        <strong>설정 방법:</strong><br>
        1. <code>scratch/clipboard-saver/app.js</code> 파일을 엽니다.<br>
        2. 상단의 <code>firebaseConfig</code> 객체를 본인의 Realtime Database 정보로 변경 및 저장합니다.<br>
        3. 변경 후 브라우저 창을 새로고침(F5) 하세요.
      </p>
    </div>
  `;
}
