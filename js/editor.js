// 담당: 김서연(컴공)
// 대본 입력, 시간 추정, 숨 쉬기 마커
// 담당: 김서연(컴공)

function initializePaceCueEditor() {
  if (window.PaceCueEditor) return;

  const scriptInput = document.querySelector('#script-input');
  const fileInput = document.querySelector('#script-file');
  const confirmButton = document.querySelector('#confirm-btn');
  const startButton = document.querySelector('#start-practice-btn');
  const minutesInput = document.querySelector('#target-minutes');
  const secondsInput = document.querySelector('#target-seconds');
  const markerToggle = document.querySelector('#breath-toggle');
  const preview = document.querySelector('#prompter-text');
  const estimatedTime = document.querySelector('#estimated-time');
  const characterCount = document.querySelector('#character-count');

  if (
    !scriptInput || !fileInput || !confirmButton || !startButton ||
    !minutesInput || !secondsInput || !markerToggle ||
    !preview || !estimatedTime
  ) {
    console.log('editor.js에 필요한 HTML 요소를 찾지 못했습니다.');
    return;
  }

  // 현재 대본과 마커
  let currentText = null;
  let words = [];
  let markers = [];

  // 연습·파일 읽기 상태
  let practiceLocked = false;
  let fileLoading = false;
  let fileVersion = 0;
  let activeFileRequest = 0;

  let mode = 'prompter';

  // 팀 pace.js의 초기 설정과 동일한 값
  let targetSPM = 330;
  let toleranceSPM = 50;

  // 안내 문구
  const message = document.createElement('p');
  message.id = 'editor-status';
  message.setAttribute('role', 'status');
  startButton.parentElement.after(message);

  // 마이크 사용 동의
  // 실제 마이크 시작은 음성 인식 담당자가 연결합니다.
  const consentLabel = document.createElement('label');
  const microphoneConsent = document.createElement('input');

  microphoneConsent.type = 'checkbox';
  microphoneConsent.id = 'microphone-consent';

  consentLabel.appendChild(microphoneConsent);
  consentLabel.appendChild(
    document.createTextNode(
      ' 음성 인식과 속도 측정을 위한 마이크 사용에 동의합니다.'
    )
  );

  startButton.parentElement.before(consentLabel);

  fileInput.accept = '.txt,.docx';
  preview.style.whiteSpace = 'pre-wrap';

  // ========================================
  // 1. 기본 함수
  // ========================================

  function showMessage(text) {
    message.textContent = text;
  }

  function isSpace(character) {
    return (
      character === ' ' ||
      character === '\n' ||
      character === '\r' ||
      character === '\t' ||
      character === '　'
    );
  }

  function countCharacters(text) {
    let count = 0;

    for (let i = 0; i < text.length; i++) {
      if (!isSpace(text[i])) {
        count++;
      }
    }

    return count;
  }

  function isPunctuation(character) {
    return ',，、.。!?！？;；:：'.indexOf(character) !== -1;
  }

  function isClosingQuote(character) {
    return '"\'”’」』）)]'.indexOf(character) !== -1;
  }

  function isOnlyPunctuation(text) {
    for (let i = 0; i < text.length; i++) {
      if (
        !isPunctuation(text[i]) &&
        !isClosingQuote(text[i]) &&
        text[i] !== '…'
      ) {
        return false;
      }
    }

    return text.length > 0;
  }

  function endsWithPunctuation(text) {
    let index = text.length - 1;

    // 닫는 따옴표나 괄호가 있으면 그 앞을 확인합니다.
    while (index >= 0 && isClosingQuote(text[index])) {
      index--;
    }

    if (index < 0) return false;

    return isPunctuation(text[index]);
  }

  // ========================================
  // 2. 대본을 어절로 나누기
  // ========================================

  function makeWords(text) {
    const result = [];
    let index = 0;

    while (index < text.length) {
      if (isSpace(text[index])) {
        index++;
      } else {
        const start = index;

        while (
          index < text.length &&
          !isSpace(text[index])
        ) {
          index++;
        }

        const wordText = text.slice(start, index);

        // 재연님 모듈처럼 따로 적힌 문장부호는
        // 앞 어절에 붙입니다.
        if (
          result.length > 0 &&
          isOnlyPunctuation(wordText)
        ) {
          const previous = result[result.length - 1];

          previous.text = previous.text + wordText;
          previous.end = index;
        } else {
          result.push({
            text: wordText,
            start: start,
            end: index,
            index: result.length
          });
        }
      }
    }

    return result;
  }

  // ========================================
  // 3. 숨쉬기 마커 계산
  // ========================================

  // 긴 구간에서 25자에 가까운 어절 경계를 찾습니다.
  // 10자 미만 조각은 피합니다.
  function splitLongSection(start, end) {
    while (start < end) {
      let total = 0;

      for (let i = start; i <= end; i++) {
        total += countCharacters(words[i].text);
      }

      if (total <= 35) return;

      let length = 0;
      let bestIndex = -1;
      let bestDistance = Infinity;

      for (let i = start; i < end; i++) {
        length += countCharacters(words[i].text);

        const remaining = total - length;

        if (
          length >= 10 &&
          length <= 35 &&
          remaining >= 10
        ) {
          const distance = Math.abs(length - 25);

          if (distance < bestDistance) {
            bestIndex = i;
            bestDistance = distance;
          }
        }
      }

      // 긴 단어 때문에 35자 이내 분할이 불가능하면
      // 단어 내부를 자르지 않고 어절 경계를 우선합니다.
      if (bestIndex === -1) {
        length = 0;

        for (let i = start; i < end; i++) {
          length += countCharacters(words[i].text);

          if (
            length >= 10 &&
            total - length >= 10
          ) {
            const distance = Math.abs(length - 25);

            if (distance < bestDistance) {
              bestIndex = i;
              bestDistance = distance;
            }
          }
        }
      }

      if (bestIndex === -1) return;

      markers[bestIndex] = true;
      start = bestIndex + 1;
    }
  }

  function rebuild() {
    const text = scriptInput.value.trim();

    // 같은 대본이면 수동 편집한 마커를 유지합니다.
    if (text === currentText) return;

    currentText = text;
    words = makeWords(text);
    markers = [];

    let sectionStart = 0;

    for (let i = 0; i < words.length; i++) {
      markers.push(false);
    }

    for (let i = 0; i < words.length; i++) {
      let lineBreak = false;

      if (i < words.length - 1) {
        const gap = text.slice(
          words[i].end,
          words[i + 1].start
        );

        lineBreak =
          gap.indexOf('\n') !== -1 ||
          gap.indexOf('\r') !== -1;
      }

      const punctuation =
        endsWithPunctuation(words[i].text);

      if (
        punctuation ||
        lineBreak ||
        i === words.length - 1
      ) {
        splitLongSection(sectionStart, i);

        // 다음 문단이 있어도 문장부호 뒤에 넣습니다.
        // 문서 맨 끝에는 넣지 않습니다.
        if (
          punctuation &&
          i < words.length - 1
        ) {
          markers[i] = true;
        }

        sectionStart = i + 1;
      }
    }
  }

  // ========================================
  // 4. 입력 상태와 대본 미리보기
  // ========================================

  function syncInputs() {
    const empty = scriptInput.value.trim() === '';

    confirmButton.disabled =
      empty || fileLoading || practiceLocked;

    startButton.disabled =
      empty || fileLoading || practiceLocked;

    scriptInput.disabled = practiceLocked;
    fileInput.disabled = fileLoading || practiceLocked;
    minutesInput.disabled = practiceLocked;
    secondsInput.disabled = practiceLocked;
    markerToggle.disabled = practiceLocked;
    microphoneConsent.disabled = practiceLocked;

    if (characterCount) {
      characterCount.textContent =
        '글자 수: ' +
        countCharacters(scriptInput.value) +
        '자 (공백 제외)';
    }
  }

  function renderPreview() {
    // 실제 재생 중에는 프롬프터 화면을 덮어쓰지 않습니다.
    if (practiceLocked) return;

    rebuild();

    preview.textContent = '';
    let lastEnd = 0;

    for (let i = 0; i < words.length; i++) {
      preview.appendChild(
        document.createTextNode(
          currentText.slice(lastEnd, words[i].start)
        )
      );

      const word = document.createElement('span');
      word.textContent = words[i].text;
      preview.appendChild(word);

      if (
        markerToggle.checked &&
        i < words.length - 1
      ) {
        const button = document.createElement('button');

        button.type = 'button';
        button.setAttribute('data-after-word', i);
        button.style.fontSize = 'inherit';
        button.style.cursor = 'pointer';

        if (markers[i]) {
          button.textContent = ' / ';
          button.setAttribute('aria-label', '마커 삭제');
        } else {
          button.textContent = '+';
          button.setAttribute('aria-label', '마커 추가');
        }

        preview.appendChild(button);
      }

      lastEnd = words[i].end;
    }
  }

  // ========================================
  // 5. 목표 시간과 전달할 데이터
  // ========================================

  function readTargetSeconds() {
    const minutes = Number(minutesInput.value);
    const seconds = Number(secondsInput.value);

    if (
      minutesInput.value.trim() === '' ||
      secondsInput.value.trim() === '' ||
      !Number.isSafeInteger(minutes) ||
      !Number.isSafeInteger(seconds) ||
      minutes < 0 ||
      seconds < 0 ||
      seconds > 59 ||
      !Number.isSafeInteger(minutes * 60 + seconds) ||
      minutes * 60 + seconds <= 0
    ) {
      throw new Error(
        '분은 0 이상, 초는 0~59의 정수로 입력해 주세요. ' +
        '목표 시간은 0초보다 길어야 합니다.'
      );
    }

    return minutes * 60 + seconds;
  }

  function getPracticeData() {
    rebuild();

    if (currentText === '') {
      throw new Error('대본을 먼저 입력해 주세요.');
    }

    const targetSeconds = readTargetSeconds();

    const pauseMarkers = [];
    const indices = [];
    const wordData = [];

    let markedScript = '';

    for (let i = 0; i < words.length; i++) {
      wordData.push({
        text: words[i].text,
        start: words[i].start,
        end: words[i].end,
        index: i
      });

      markedScript += currentText.slice(
        words[i].start,
        words[i].end
      );

      if (markerToggle.checked && markers[i]) {
        indices.push(i);

        pauseMarkers.push({
          afterWordIndex: i,
          durationMs: 500
        });

        markedScript += ' / ';
      }

      if (i < words.length - 1) {
        markedScript += currentText.slice(
          words[i].end,
          words[i + 1].start
        );
      }
    }

    // 재연님 모듈의 최소 어절 표시 시간: 40ms
    const minimumTime =
      indices.length * 500 + words.length * 40;

    if (targetSeconds * 1000 < minimumTime) {
      throw new Error(
        '목표 시간이 너무 짧습니다. ' +
        '시간을 늘리거나 마커를 줄여 주세요.'
      );
    }

    return {
      scriptText: currentText,
      markedScript: markedScript,
      words: wordData,
      targetSeconds: targetSeconds,
      mode: mode,
      microphoneConsent: microphoneConsent.checked,
      markerEnabled: markerToggle.checked,
      markerCount: indices.length,
      markerAfterWordIndices: indices,
      pauseSecondsPerMarker: 0.5,
      pauseMarkers: pauseMarkers
    };
  }

  function setPracticeLocked(locked) {
    practiceLocked = locked;

    if (locked) {
      fileVersion++;
    }

    syncInputs();

    const buttons = preview.querySelectorAll(
      'button[data-after-word]'
    );

    for (let i = 0; i < buttons.length; i++) {
      buttons[i].disabled = locked;
    }
  }

  function setMode(value) {
    if (
      value === 'prompter' ||
      value === 'realtime'
    ) {
      mode = value;
    }
  }

  // ========================================
  // 6. 속도와 판정 표시
  // ========================================

  function setTargetSpeedRange(target, tolerance) {
    if (
      !Number.isFinite(target) ||
      target <= 0 ||
      !Number.isFinite(tolerance) ||
      tolerance < 0
    ) {
      throw new Error(
        '속도 기준을 올바른 숫자로 전달해 주세요.'
      );
    }

    targetSPM = target;
    toleranceSPM = tolerance;

    const ids = [
      'target-speed-range',
      'real-target-speed-range'
    ];

    for (let i = 0; i < ids.length; i++) {
      const element = document.getElementById(ids[i]);

      if (element) {
        element.textContent =
          Math.max(0, target - tolerance) +
          '~' +
          (target + tolerance) +
          ' 음절/분';
      }
    }
  }

  function updatePaceDisplay(data, measured) {
    if (measured === undefined) {
      measured = true;
    }

    let speed = null;
    let state = '';

    if (typeof data === 'number') {
      speed = data;
    } else if (data) {
      speed = data.currentSPM;
      state = data.status;
    }

    let label = '측정 대기';
    let background = '';

    if (!measured) {
      label = '마이크 미사용';
    } else if (state === 'warming-up') {
      label = '측정 준비 중';
    } else if (
      typeof speed === 'number' &&
      Number.isFinite(speed) &&
      speed >= 0
    ) {
      // 팀 모듈의 판정이 없으면 SPM으로 분류합니다.
      if (
        state !== 'fast' &&
        state !== 'normal' &&
        state !== 'slow'
      ) {
        if (speed > targetSPM + toleranceSPM) {
          state = 'fast';
        } else if (speed < targetSPM - toleranceSPM) {
          state = 'slow';
        } else {
          state = 'normal';
        }
      }

      if (state === 'fast') {
        label = '빠름';
        background = '#ffe3df';
      } else if (state === 'slow') {
        label = '느림';
        background = '#e4eaff';
      } else {
        label = '적정';
        background = '#dbf0d5';
      }
    }

    const prefixes = ['', 'real-'];

    for (let i = 0; i < prefixes.length; i++) {
      const speedText = document.getElementById(
        prefixes[i] + 'current-speed'
      );

      const statusText = document.getElementById(
        prefixes[i] + 'speed-status'
      );

      if (speedText) {
        speedText.textContent = '--';

        if (
          label === '빠름' ||
          label === '적정' ||
          label === '느림'
        ) {
          speedText.textContent = Math.round(speed);
        }
      }

      if (statusText) {
        statusText.textContent = label;
        statusText.style.backgroundColor = background;
      }
    }
  }

  // ========================================
  // 7. 파일 읽기용 추가 API
  //
  // 아래 file.text(), JSZip, DOMParser는
  // 기본 DOM 실습 외에 추가로 필요한 부분입니다.
  // async/await는 파일 읽기를 기다리기 위해 사용합니다.
  // ========================================

  function finishFile(text, request) {
    if (request !== activeFileRequest) return;

    activeFileRequest = 0;
    fileLoading = false;

    if (request === fileVersion) {
      if (text.trim() === '') {
        showMessage('파일에 대본이 없습니다.');
      } else {
        scriptInput.value = text;
        currentText = null;
        estimatedTime.textContent = '-- 분 -- 초';

        renderPreview();
        showMessage('파일을 불러왔습니다.');
      }
    }

    syncInputs();
  }

  function failFile(request) {
    if (request !== activeFileRequest) return;

    activeFileRequest = 0;
    fileLoading = false;

    if (request === fileVersion) {
      showMessage(
        '파일을 읽지 못했습니다. ' +
        '파일 형식과 인터넷 연결을 확인해 주세요.'
      );
    }

    syncInputs();
  }

  async function readTextFile(file, request) {
    try {
      const text = await file.text();
      finishFile(text, request);
    } catch (error) {
      failFile(request);
    }
  }

  async function readDocxFile(file, request) {
    try {
      const zip = await window.JSZip.loadAsync(file);
      const documentFile = zip.file('word/document.xml');

      if (!documentFile) {
        failFile(request);
        return;
      }

      const xmlText = await documentFile.async('string');

      const parser = new DOMParser();
      const xml = parser.parseFromString(
        xmlText,
        'application/xml'
      );

      if (xml.querySelector('parsererror')) {
        failFile(request);
        return;
      }

      const namespace =
        'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

      const paragraphs = xml.getElementsByTagNameNS(
        namespace,
        'p'
      );

      let text = '';

      for (let i = 0; i < paragraphs.length; i++) {
        const elements =
          paragraphs[i].getElementsByTagName('*');

        for (let j = 0; j < elements.length; j++) {
          const element = elements[j];

          if (element.namespaceURI === namespace) {
            if (element.localName === 't') {
              text += element.textContent;
            } else if (element.localName === 'tab') {
              text += '\t';
            } else if (
              element.localName === 'br' ||
              element.localName === 'cr'
            ) {
              text += '\n';
            }
          }
        }

        if (i < paragraphs.length - 1) {
          text += '\n';
        }
      }

      finishFile(text, request);
    } catch (error) {
      failFile(request);
    }
  }

  function loadDocx(file, request) {
    if (window.JSZip) {
      readDocxFile(file, request);
      return;
    }

    const library = document.createElement('script');

    library.src =
      'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';

    const timer = setTimeout(function () {
      library.remove();
      failFile(request);
    }, 15000);

    library.onload = function () {
      clearTimeout(timer);

      if (request !== activeFileRequest) return;

      if (request !== fileVersion) {
        fileLoading = false;
        syncInputs();
        return;
      }

      if (window.JSZip) {
        readDocxFile(file, request);
      } else {
        failFile(request);
      }
    };

    library.onerror = function () {
      clearTimeout(timer);
      failFile(request);
    };

    document.head.appendChild(library);
  }

  // ========================================
  // 8. 이벤트 연결
  // ========================================

  scriptInput.addEventListener('input', function () {
    fileVersion++;
    currentText = null;
    estimatedTime.textContent = '-- 분 -- 초';

    renderPreview();
    syncInputs();
    showMessage('');
  });

  fileInput.addEventListener('change', function () {
    const file = fileInput.files[0];

    if (!file) return;

    const name = file.name.toLowerCase();
    const extension = name.slice(name.lastIndexOf('.'));

    if (
      extension !== '.txt' &&
      extension !== '.docx'
    ) {
      showMessage('TXT 또는 DOCX 파일만 선택해 주세요.');
      fileInput.value = '';
      return;
    }

    fileVersion++;
    const request = fileVersion;
    activeFileRequest = request;

    fileLoading = true;
    syncInputs();
    showMessage('파일을 읽는 중입니다.');

    fileInput.value = '';

    if (extension === '.txt') {
      readTextFile(file, request);
    } else {
      loadDocx(file, request);
    }
  });

  confirmButton.addEventListener('click', function () {
    const seconds = Math.ceil(
      countCharacters(scriptInput.value) / 320 * 60
    );

    estimatedTime.textContent =
      Math.floor(seconds / 60) +
      '분 ' +
      seconds % 60 +
      '초';

    renderPreview();

    showMessage(
      '대본을 확인했습니다. 목표 시간을 설정해 주세요.'
    );
  });

  markerToggle.addEventListener('change', function () {
    renderPreview();
  });

  preview.addEventListener('click', function (event) {
    if (practiceLocked) return;

    const indexText = event.target.getAttribute(
      'data-after-word'
    );

    if (indexText === null) return;

    const index = Number(indexText);
    markers[index] = !markers[index];

    renderPreview();

    const button = preview.querySelector(
      '[data-after-word="' + index + '"]'
    );

    if (button) {
      button.focus();
    }
  });

  const sliderIds = [
    'font-size',
    'real-font-size'
  ];

  const targetIds = [
    'prompter-text',
    'presentation-flow'
  ];

  for (let i = 0; i < sliderIds.length; i++) {
    const slider = document.getElementById(sliderIds[i]);
    const target = document.getElementById(targetIds[i]);

    if (slider && target) {
      target.style.fontSize = slider.value + 'px';

      slider.addEventListener('input', function () {
        target.style.fontSize = slider.value + 'px';
      });
    }
  }

  const prompterModeButton =
    document.querySelector('#prompter-mode-btn');

  const realModeButton =
    document.querySelector('#real-mode-btn');

  if (prompterModeButton) {
    prompterModeButton.addEventListener('click', function () {
      if (!practiceLocked) {
        setMode('prompter');
      }
    });
  }

  if (realModeButton) {
    realModeButton.addEventListener('click', function () {
      if (!practiceLocked) {
        setMode('realtime');
      }
    });
  }

  startButton.addEventListener('click', function () {
    if (fileLoading || practiceLocked) return;

    try {
      const data = getPracticeData();

      showMessage('대본 준비가 완료되었습니다.');

      // 통합 담당이 등록한 함수를 호출합니다.
      if (
        typeof window.PaceCueEditor.onReady === 'function'
      ) {
        window.PaceCueEditor.onReady(data);
      } else {
        showMessage(
          '대본 준비가 완료되었습니다. ' +
          '화면 전환은 통합 담당의 연결이 필요합니다.'
        );
      }
    } catch (error) {
      showMessage(error.message);
    }
  });

  // ========================================
  // 9. 다른 담당자가 사용할 함수
  // ========================================

  window.PaceCueEditor = {
    getPracticeData: getPracticeData,
    renderPreview: renderPreview,
    setPracticeLocked: setPracticeLocked,
    setMode: setMode,
    updatePaceDisplay: updatePaceDisplay,
    setTargetSpeedRange: setTargetSpeedRange,
    showMessage: showMessage,
    onReady: null
  };

  syncInputs();
  renderPreview();
  setTargetSpeedRange(targetSPM, toleranceSPM);
}

// HTML을 읽은 다음 초기화합니다.
if (document.readyState === 'loading') {
  document.addEventListener(
    'DOMContentLoaded',
    initializePaceCueEditor
  );
} else {
  initializePaceCueEditor();
}
// 담당: 편채영
