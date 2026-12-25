# 방학 중 자기주도학습 계획표 및 실천 점검 웹앱

고등학교 교사와 학생이 별도 설치 없이 브라우저에서 바로 사용할 수 있는 단일 HTML(`index.html`) 기반 방학 자기주도학습 계획표·실천 점검·Google Sheets 제출 웹앱입니다.

## 파일 구성
- `index.html`: 단일 HTML 웹앱 (Tailwind CSS CDN, 순수 JavaScript, A4 인쇄 최적화, localStorage 학번·이름별 분리 저장)
- `Code.gs`: Google Apps Script 백엔드 (`제출요약`, `일별상세`, `원본백업` 시트 자동 생성 및 `LockService` 동시 제출 보호)
- `api/gas.js`: Vercel 서버리스 보안 프록시 (`/api/gas`)
- `vercel.json` / `.env.example`: Vercel 배포 설정 및 환경변수 예시

## GitHub + Vercel + Google Sheets 연동 방법
1. **Google Sheets & Apps Script 설정**
   - 새 Google 스프레드시트를 만들고 **[확장 프로그램 > Apps Script]**를 엽니다.
   - `Code.gs` 전체 코드를 붙여넣고 저장합니다.
   - **[프로젝트 설정 > 스크립트 속성]**에 `TEACHER_PIN` (교사용 4자리 이상 비밀번호, 미설정 시 초기값 `0314`)을 등록합니다.
   - **[배포 > 새 배포 > 웹 앱]**에서 **실행 주체: 나 / 액세스 권한: 모든 사용자**로 배포하고 웹 앱 URL을 복사합니다.
2. **GitHub → Vercel 배포**
   - 이 폴더(`index.html`, `api/gas.js`, `vercel.json`)를 GitHub 새 저장소에 업로드합니다.
   - Vercel에서 **[Add New > Project]**로 저장소를 Import하고 **Environment Variables**에 `GAS_WEBAPP_URL` = 위 웹 앱 URL을 등록한 뒤 Deploy합니다.
   - 배포된 주소로 접속하면 `/api/gas` 프록시가 자동 감지되어 학생과 교사가 별도 URL 입력 없이 바로 제출·점검할 수 있습니다.
