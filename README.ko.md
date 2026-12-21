<p align="center">
  <img src="icon.png" alt="Breeder" width="72" />
</p>

<h1 align="center">Breeder</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-breeder"><img src="https://img.shields.io/npm/v/dsh-breeder" alt="npm version" /></a>
</p>

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Breeder(`dsh-breeder`)는 벤치마크 검증을 거친 작업 지침을 DeepSeek Harness에 제공하는 플러그인입니다. 패키지 안에 포함된 검증된 지침을 지원되는 대화에 자동으로 적용하므로, 사용자가 직접 실험을 돌리지 않아도 공정 비교 결과를 그대로 활용할 수 있습니다. 독립 평가를 통과한 지침만 배포본에 포함됩니다.

## 주요 기능

- **내장 지침 자동 적용**: 별도 모델 호출 없이 검증된 시스템 지침을 대화에 추가합니다.
- **별도 설정·API 키 불필요**: 설치 직후 내장 기본값으로 바로 동작합니다.
- **사용자 제어**: **Settings → Breeder**에서 자동 적용을 전체 또는 프로젝트별로 켜고 끄거나 목표 설정을 바꿀 수 있습니다.
- **선택적 텍스트 리뷰**: 연결된 DeepSeek 계정으로 초안 생성, 조건부 검토, 전체 검토 비교를 필요할 때 실행할 수 있습니다.

## 설치 방법

저장소를 복제하거나 직접 빌드할 필요 없이 npm 패키지 `dsh-breeder`를 설치하면 됩니다.

1. **DeepSeek Harness UI**: **Settings → Plugins**(또는 플러그인 마켓)에서 npm 패키지 `dsh-breeder`를 추가한 뒤 **Install**, **Enable**을 누릅니다.
2. **Harness CLI**:
   ```sh
   dsh plugin --profile web add dsh-breeder
   ```
3. DeepSeek Harness를 재시작하고 프로젝트 세션을 엽니다.
4. **Settings → Breeder**에서 자동 적용이 켜져 있는지 확인합니다.

내장 지침 적용, **Settings → Breeder**, `/breeder doctor`, `/breeder review`에는 Bun이 필요하지 않습니다. Bun은 워크플로우 관리 UI, `/breeder demo`·`race`·`status`·`migrate`, 소스 빌드, 벤치마크 스크립트에서만 사용됩니다.

## 자동 적용 방식

내장 지침 자동 적용은 **기본으로 켜져 있습니다**. 열린 프로젝트 디렉터리(절대 경로)와 `deepseek-v4.1-flash-1214`(또는 `deepseek`·`deepseek-account`의 `deepseek-flash` 별칭)에 해당하는 모델이 확인되고, 더 높은 우선순위 규칙이 없을 때 적용됩니다.

우선순위(높은 순):

1. 진행 중인 실시간 비교 또는 라우팅 실험
2. 프로젝트나 작업 유형에 승인된 모델별 정책
3. 프로젝트에 승인된 전략 스택
4. 보존된 롤백 상태 또는 `BREEDER_GOAL` 환경 변수
5. 자동 적용 토글(`Off`이면 적용 중지)
6. 일치하는 내장 기본 지침

자동 적용을 끄려면 **Settings → Breeder**에서 **모든 프로젝트 기본값** 또는 **이 프로젝트**를 **Off**로 바꿉니다(다음 대화 턴부터 적용). **권장 설정 복원**은 승인 기록을 유지한 채 전역 기본값을 켜고 프로젝트 재정의를 지웁니다.

## 품질·균형·절약 설정

**Settings → Breeder**의 **품질(Quality)**, **균형(Balanced)**, **절약(Economy)**은 같은 작업에 여러 후보 지침이 있을 때 선택 기준을 정합니다.

- **품질**: 통과 수 → 최저 단일 과제 피크 토큰 → 총 토큰
- **균형**: 통과 수 → 총 토큰
- **절약**: 총 토큰 → 통과 수

현재 배포본에는 검증된 `general` 범위 지침(`doc:baseline:~planning3`) **하나만** 들어 있으므로, 세 목표 모두 같은 지침을 선택합니다.

## 공정 진화와 검증 방법

작업 지침은 사용자 대화 밖에서 다음 순서로 개발·검증됩니다.

`후보 생성 → 기존 지침과 비교 → 독립 과제 검증 → 반복 실행 및 회귀 검사 → 우승 지침 선별 → 검토 후 내장 → 사용자 대화에 자동 적용`

연구용 도구(`src/strategy.ts`, `src/tool-evolution.ts`, `src/design-study.ts`, `scripts/`)에서는 A/B 설계 비교, 조건부 검토, 도구 일괄 호출, 기존 동작 보존 검증 등을 시험합니다. 이 연구 후보들은 현재 내장 지침(`doc:baseline:~planning3`)과 별개입니다. 플러그인은 사용자 환경에서 무단으로 모델을 호출하거나 코드를 자체 수정·재학습하지 않습니다.

## 검증된 벤치마크 결과

내장 지침 `doc:baseline:~planning3`(`deepseek-v4.1-flash-1214`):

> Preserve existing behavior; make the smallest change and emit minimal output.

| 지표 (독립 검증 과제 18개) | 기준(추가 지침 없음) | `doc:baseline:~planning3` | 변화 |
| --- | --- | --- | --- |
| 성공한 과제 | 18 / 18 | 18 / 18 | 유지 |
| 총 토큰 | 9,245 | 7,424 | −19.7% |
| 총 실행 시간 | 28,451 ms | 25,476 ms | −10.5% |

**해석 시 주의**: 18개 내부 독립 과제(`benchmarks/3.25.0/`)에서 기준과 비교한 결과입니다. 외부 공식 벤치마크 순위가 아니며 모든 실사용 프로젝트에서 같은 절감 효과를 보장하지 않습니다. 이 작은 평가 세트에서의 100% 성공률을 일반적인 코딩 능력으로 해석하면 안 되며, 함께 실험한 일부 후보는 기준보다 성능이 낮거나 토큰을 더 썼습니다.

## 선택적 텍스트 리뷰

연결된 DeepSeek 계정으로 텍스트 리뷰를 직접 실행할 수 있습니다. 모델 호출이 포함된 명령은 2분 안에 `/breeder review confirm <code>`로 확인해야 실행됩니다.

| 명령 | 용도 |
| --- | --- |
| `/breeder` | **Settings → Breeder** 워크플로우 관리 열기를 안내합니다. |
| `/breeder doctor` | 세션과 Settings 클라이언트 연결 상태를 확인합니다. |
| `/breeder review <request>` | 초안 생성, 독립 검토, 필요 시 1회 수정(2–3회 호출). |
| `/breeder review --auto <request>` | 300자 이하 한 줄 변환은 검토 생략(1–3회 호출). |
| `/breeder review --compare <request>` | 같은 초안으로 전체 검토와 조건부 경로를 비교(2–3회 호출). |

```text
/breeder review --auto 다음 문장을 줄여 줘: 작업한 내용을 저장한 뒤 창을 다시 열어 주세요.
```

`/breeder review --stats`, `--rate`, `cancel` 같은 로컬 명령은 모델 호출 없이 바로 처리됩니다. 오프라인 데모(`/breeder demo`)와 계획·서명만 반환하는 `/breeder migrate`를 비롯한 전체 명령은 [docs/commands.md](docs/commands.md)에서 확인할 수 있습니다.

## 개인정보와 비용

| 모드 | 추가 모델 호출 | 컨텍스트·비용 영향 | API 키 |
| --- | --- | --- | --- |
| 내장 기본 지침 | 0회 | 시스템 프롬프트에 지침 문장 포함(입력 토큰 0은 아님, 별도 호출 없음) | 불필요 |
| 선택적 `/breeder review` | 실행당 1–3회 | DeepSeek 계정 사용량 차감 | 불필요(계정 사용) |
| 개발자 실시간 벤치마크 | 스크립트 상한 내 | 승인 플래그 지정 시에만 유료 API 사용 | 필요(`DEEPSEEK_API_KEY`) |

`/breeder review` 기능에 한해, 요청은 4,000자 이하의 검증된 DeepSeek V4.1 Flash 1214 계정 모델로만 실행되며 이전 대화나 프로젝트 파일을 읽고 수정하거나 테스트하지 않습니다. 비교 통계는 원문·답변 없이 메모리에만 보관되며(최대 100개 세션·프로젝트 조합 × 100건), 종료 시 사라집니다. 일반 Harness 대화는 기존 Harness의 파일 접근 정책을 그대로 따릅니다.

## 개발자 문서 및 라이선스

- 전체 명령어 레퍼런스: [docs/commands.md](docs/commands.md)
- 소스 빌드(`bun install --frozen-lockfile`, `bun run pack:plugin`), 오프라인 스크립트, 벤치마크 가이드: [docs/development.md](docs/development.md)
- 라이선스: 미지정(저장소에 `LICENSE` 파일과 `package.json`의 `license` 필드가 없습니다).
