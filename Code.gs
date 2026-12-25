/**
 * 방학 중 자기주도학습 계획표 및 실천 점검 — Google Apps Script 백엔드 (Code.gs)
 *
 * [설치 방법]
 * 1. 새 Google 스프레드시트 생성 > 상단 메뉴 [확장 프로그램 > Apps Script] 열기
 * 2. 이 파일 전체 내용을 붙여넣고 저장
 * 3. [프로젝트 설정 > 스크립트 속성]에 아래 속성 추가 (권장)
 *    - 키: TEACHER_PIN   / 값: 교사용 4자리 이상 비밀번호 (미설정 시 초기값 0314)
 * 4. [배포 > 새 배포 > 웹 앱]
 *    - 실행 주체: 나
 *    - 액세스 권한이 있는 사용자: 모든 사용자
 * 5. 발급된 웹 앱 URL(https://script.google.com/macros/s/.../exec)을
 *    Vercel 환경변수 GAS_WEBAPP_URL에 등록하거나 앱의 [교사 점검·연동]에 입력
 */

const SHEET_SUMMARY = '제출요약';
const SHEET_DAILY = '일별상세';
const SHEET_SNAPSHOT = '원본백업';
const DEFAULT_TEACHER_PIN = '0314';

const SUMMARY_HEADERS = [
  '학번', '이름', '학년반', '방학시작일', '방학종료일',
  '전체달성률(%)', '이번주달성률(%)', '연속실천일', '최장연속일',
  '완료', '부분완료', '미완료', '총항목', '계획시간(분)',
  '핵심목표', '최근회고', '교사피드백', '피드백시각', '제출횟수', '최근제출시각'
];

const DAILY_HEADERS = [
  '학번', '이름', '날짜', '과목', '학습내용',
  '목표시간(분)', '실천상태', '미완료사유', '이월출처', '오늘의회고'
];

const SNAPSHOT_HEADERS = ['학생키', '학번', '이름', '스냅샷JSON', '저장시각'];

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function nowKstString() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
}

function sha256Hex(str) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(str || ''),
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) {
    const v = b < 0 ? b + 256 : b;
    return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

function verifyTeacherPin(pinHash) {
  const props = PropertiesService.getScriptProperties();
  const storedHash = String(props.getProperty('TEACHER_PIN_HASH') || '').trim().toLowerCase();
  const storedPlain = String(props.getProperty('TEACHER_PIN') || DEFAULT_TEACHER_PIN).trim();
  const expected = storedHash || sha256Hex(storedPlain);
  return String(pinHash || '').trim().toLowerCase() === expected;
}

function ensureSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#0F172A');
    headerRange.setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function makeStudentKey(studentId, studentName) {
  return String(studentId || '').trim() + '::' + String(studentName || '').trim();
}

function doGet(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return jsonResponse({
    ok: true,
    mode: 'gas',
    spreadsheetName: ss ? ss.getName() : '',
    timestamp: nowKstString()
  });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = String(body.action || '').trim();
    const payload = body.payload || {};

    if (action === 'ping') {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      return jsonResponse({
        ok: true,
        mode: 'gas',
        spreadsheetName: ss.getName(),
        timestamp: nowKstString()
      });
    }

    if (action === 'submitStudent') {
      return handleSubmitStudent(payload);
    }

    if (action === 'getFeedback') {
      return handleGetFeedback(payload);
    }

    if (action === 'teacherList') {
      if (!verifyTeacherPin(payload.pinHash)) {
        return jsonResponse({ ok: false, error: '교사 PIN이 일치하지 않습니다.' });
      }
      return handleTeacherList();
    }

    if (action === 'teacherGetStudent') {
      if (!verifyTeacherPin(payload.pinHash)) {
        return jsonResponse({ ok: false, error: '교사 PIN이 일치하지 않습니다.' });
      }
      return handleTeacherGetStudent(payload);
    }

    if (action === 'teacherSaveFeedback') {
      if (!verifyTeacherPin(payload.pinHash)) {
        return jsonResponse({ ok: false, error: '교사 PIN이 일치하지 않습니다.' });
      }
      return handleTeacherSaveFeedback(payload);
    }

    return jsonResponse({ ok: false, error: '지원하지 않는 요청입니다: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: '서버 오류: ' + String(err.message || err) });
  }
}

function handleSubmitStudent(payload) {
  const studentId = String(payload.studentId || '').trim();
  const studentName = String(payload.studentName || '').trim();
  if (!studentId || !studentName) {
    return jsonResponse({ ok: false, error: '학번과 이름은 필수입니다.' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sumSheet = ensureSheet(ss, SHEET_SUMMARY, SUMMARY_HEADERS);
    const dailySheet = ensureSheet(ss, SHEET_DAILY, DAILY_HEADERS);
    const snapSheet = ensureSheet(ss, SHEET_SNAPSHOT, SNAPSHOT_HEADERS);

    const submittedAt = nowKstString();
    const s = payload.summary || {};

    // 1) 제출요약 시트 Upsert (기존 교사 피드백 및 제출 횟수 유지)
    const sumValues = sumSheet.getDataRange().getValues();
    let targetRowIdx = -1;
    let prevFeedback = '';
    let prevFeedbackAt = '';
    let prevCount = 0;

    for (let i = 1; i < sumValues.length; i += 1) {
      if (String(sumValues[i][0]).trim() === studentId && String(sumValues[i][1]).trim() === studentName) {
        targetRowIdx = i + 1;
        prevFeedback = String(sumValues[i][16] || '');
        prevFeedbackAt = String(sumValues[i][17] || '');
        prevCount = Number(sumValues[i][18]) || 0;
        break;
      }
    }

    const rowData = [
      studentId,
      studentName,
      String(payload.className || ''),
      String(payload.startDate || ''),
      String(payload.endDate || ''),
      Number(s.totalRate) || 0,
      Number(s.weekRate) || 0,
      Number(s.currentStreak) || 0,
      Number(s.bestStreak) || 0,
      Number(s.doneCount) || 0,
      Number(s.partialCount) || 0,
      Number(s.pendingCount) || 0,
      Number(s.totalCount) || 0,
      Number(s.plannedMinutes) || 0,
      String(payload.goalsText || '').slice(0, 500),
      String(s.latestReflection || '').slice(0, 400),
      prevFeedback,
      prevFeedbackAt,
      prevCount + 1,
      submittedAt
    ];

    if (targetRowIdx > 0) {
      sumSheet.getRange(targetRowIdx, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sumSheet.appendRow(rowData);
    }

    // 2) 원본백업 시트 Upsert
    const snapKey = makeStudentKey(studentId, studentName);
    const snapshotJson = String(payload.snapshotJson || '{}').slice(0, 48000);
    const snapValues = snapSheet.getDataRange().getValues();
    let snapRowIdx = -1;
    for (let i = 1; i < snapValues.length; i += 1) {
      if (String(snapValues[i][0]).trim() === snapKey) {
        snapRowIdx = i + 1;
        break;
      }
    }
    const snapRow = [snapKey, studentId, studentName, snapshotJson, submittedAt];
    if (snapRowIdx > 0) {
      snapSheet.getRange(snapRowIdx, 1, 1, snapRow.length).setValues([snapRow]);
    } else {
      snapSheet.appendRow(snapRow);
    }

    // 3) 일별상세 시트 갱신 (해당 학생 기존 행 교체)
    const dailyValues = dailySheet.getDataRange().getValues();
    const keptRows = [DAILY_HEADERS];
    for (let i = 1; i < dailyValues.length; i += 1) {
      const rId = String(dailyValues[i][0]).trim();
      const rName = String(dailyValues[i][1]).trim();
      if (!(rId === studentId && rName === studentName)) {
        keptRows.push(dailyValues[i]);
      }
    }

    const statusKo = { done: '완료', partial: '부분 완료', pending: '미완료' };
    try {
      const parsed = JSON.parse(snapshotJson);
      const daysObj = (parsed && parsed.days) || {};
      const sortedDates = Object.keys(daysObj).sort();
      for (let dIdx = 0; dIdx < sortedDates.length; dIdx += 1) {
        const dStr = sortedDates[dIdx];
        const dayData = daysObj[dStr] || {};
        const items = Array.isArray(dayData.items) ? dayData.items : [];
        const ref = String(dayData.reflection || '');
        for (let k = 0; k < items.length; k += 1) {
          const it = items[k];
          keptRows.push([
            studentId,
            studentName,
            dStr,
            String(it.subject || ''),
            String(it.title || ''),
            Number(it.minutes) || 0,
            statusKo[it.status] || '미완료',
            String(it.reason || ''),
            String(it.carriedFrom || ''),
            ref
          ]);
        }
      }
    } catch (parseErr) {
      // 스냅샷 파싱 실패 시 일별상세 갱신만 건너뜀
    }

    dailySheet.clearContents();
    dailySheet.getRange(1, 1, keptRows.length, DAILY_HEADERS.length).setValues(keptRows);

    return jsonResponse({
      ok: true,
      submittedAt: submittedAt,
      teacherFeedback: { text: prevFeedback, updatedAt: prevFeedbackAt }
    });
  } finally {
    lock.releaseLock();
  }
}

function handleGetFeedback(payload) {
  const studentId = String(payload.studentId || '').trim();
  const studentName = String(payload.studentName || '').trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sumSheet = ensureSheet(ss, SHEET_SUMMARY, SUMMARY_HEADERS);
  const values = sumSheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i += 1) {
    if (String(values[i][0]).trim() === studentId && String(values[i][1]).trim() === studentName) {
      return jsonResponse({
        ok: true,
        teacherFeedback: {
          text: String(values[i][16] || ''),
          updatedAt: String(values[i][17] || '')
        }
      });
    }
  }
  return jsonResponse({ ok: true, teacherFeedback: { text: '', updatedAt: '' } });
}

function handleTeacherList() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sumSheet = ensureSheet(ss, SHEET_SUMMARY, SUMMARY_HEADERS);
  const values = sumSheet.getDataRange().getValues();
  const students = [];
  for (let i = 1; i < values.length; i += 1) {
    const r = values[i];
    if (!r[0] && !r[1]) continue;
    students.push({
      studentId: String(r[0] || ''),
      studentName: String(r[1] || ''),
      className: String(r[2] || ''),
      startDate: String(r[3] || ''),
      endDate: String(r[4] || ''),
      totalRate: Number(r[5]) || 0,
      weekRate: Number(r[6]) || 0,
      currentStreak: Number(r[7]) || 0,
      bestStreak: Number(r[8]) || 0,
      doneCount: Number(r[9]) || 0,
      partialCount: Number(r[10]) || 0,
      pendingCount: Number(r[11]) || 0,
      totalCount: Number(r[12]) || 0,
      plannedMinutes: Number(r[13]) || 0,
      goalsText: String(r[14] || ''),
      latestReflection: String(r[15] || ''),
      teacherFeedback: String(r[16] || ''),
      feedbackAt: String(r[17] || ''),
      submitCount: Number(r[18]) || 1,
      submittedAt: String(r[19] || '')
    });
  }
  return jsonResponse({ ok: true, students: students });
}

function handleTeacherGetStudent(payload) {
  const snapKey = makeStudentKey(payload.studentId, payload.studentName);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const snapSheet = ensureSheet(ss, SHEET_SNAPSHOT, SNAPSHOT_HEADERS);
  const values = snapSheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i += 1) {
    if (String(values[i][0]).trim() === snapKey) {
      return jsonResponse({
        ok: true,
        snapshotJson: String(values[i][3] || ''),
        updatedAt: String(values[i][4] || '')
      });
    }
  }
  return jsonResponse({ ok: true, snapshotJson: '', updatedAt: '' });
}

function handleTeacherSaveFeedback(payload) {
  const studentId = String(payload.studentId || '').trim();
  const studentName = String(payload.studentName || '').trim();
  const feedback = String(payload.feedback || '').trim().slice(0, 500);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sumSheet = ensureSheet(ss, SHEET_SUMMARY, SUMMARY_HEADERS);
    const values = sumSheet.getDataRange().getValues();
    const nowStr = nowKstString();

    for (let i = 1; i < values.length; i += 1) {
      if (String(values[i][0]).trim() === studentId && String(values[i][1]).trim() === studentName) {
        sumSheet.getRange(i + 1, 17, 1, 2).setValues([[feedback, nowStr]]);
        return jsonResponse({ ok: true, updatedAt: nowStr });
      }
    }
    return jsonResponse({ ok: false, error: '해당 학생의 제출 기록을 찾을 수 없습니다.' });
  } finally {
    lock.releaseLock();
  }
}
