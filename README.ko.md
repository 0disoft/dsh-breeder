# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

`dsh-breeder`는 프로젝트에 적용하기 전에 같은 요청으로 작업 지시와 검토 전략을 비교하는 실험용 DeepSeek Harness 플러그인입니다.

## 기능

- **대화창 텍스트 검토 및 비교**: 프로젝트 세션에서 초안 단독, 조건부 검토, 전체 검토·수정 흐름을 실행하고 같은 초안 기준으로 결과를 비교하며 사용자 평가를 기록합니다.
- **번들 기본 지시**: `deepseek-v4.1-flash-1214`(`general` 범위)용 검증된 시스템 프롬프트 지시를 포함하며 **Settings → Breeder**에서 선택 상태를 관리합니다.
- **워크플로우 관리 UI**: Harness 내부 또는 독립 실행형 로컬 관리자(`bun run ui`)에서 세션, 실행 기록, 승인 상태, 프로젝트 설정을 확인합니다.
- **오프라인 벤치마크 및 진화 스크립트**: 고정 픽스처와 QuickJS 격리 과제를 로컬에서 재생합니다. 유료 모델 실행은 CLI 플래그로 명시적으로 승인하지 않으면 차단됩니다.

## 설치

[Bun](https://bun.sh)과 호환되는 DeepSeek Harness 데스크톱 빌드가 필요합니다.

```sh
bun install --frozen-lockfile
bun run pack:plugin
```

생성된 `.cache/dsh-breeder-<version>.tgz`를 DeepSeek Harness에 로컬 플러그인으로 설치하고 재시작한 뒤 프로젝트 세션을 여세요.

## 사용법

### Harness 명령

열린 프로젝트 세션에서 `/breeder`를 실행합니다. `/breeder doctor`와 `/breeder lang <code>`는 프로젝트 디렉터리가 없어도 동작합니다.

| 명령 | 동작 |
| --- | --- |
| `/breeder` | **Settings → Breeder**에서 워크플로우 관리를 열도록 안내합니다. |
| `/breeder demo` | 번들된 오프라인 워크플로우 데이터를 재생합니다(실제 벤치마크 아님). |
| `/breeder race` | 현재 프로젝트 디렉터리에서 워크플로우 비교를 실행합니다. |
| `/breeder status` | 현재 프로젝트 디렉터리에 저장된 워크플로우 상태를 표시합니다. |
| `/breeder migrate` | 현재 프로젝트 디렉터리의 워크플로우 마이그레이션을 실행합니다. |
| `/breeder run <arg>` | **Settings → Breeder** 관리자로 전달할 실행 요청을 대기열에 등록합니다. |
| `/breeder compare <arg>` | **Settings → Breeder** 관리자로 전달할 비교 요청을 대기열에 등록합니다. |
| `/breeder verify <arg>` | **Settings → Breeder** 관리자로 전달할 검증 요청을 대기열에 등록합니다. |
| `/breeder review ...` | 대화창 텍스트 검토 및 비교 명령을 실행합니다(아래 표 참조). |
| `/breeder doctor` | 세션 및 Settings 클라이언트 연결 상태를 표시합니다. |
| `/breeder lang <code>` | 세션 출력 언어를 설정합니다(`en`, `ko`, `zh-Hans`, `hi`, `es`, `fr`). |
| `/breeder stop` | 현재 세션의 활성 관리 서버 종료를 요청합니다. |

### 텍스트 검토 명령

검토 명령은 같은 세션과 프로젝트에서 2분 이내에 확인 명령을 실행해야 시작됩니다.

| 명령 | 동작 | 모델 호출 |
| --- | --- | --- |
| `/breeder review <request>` | 초안을 만들고 독립 검토를 수행한 뒤 필요하면 한 번 수정합니다. | 2–3회 |
| `/breeder review --single <request>` | 검토 없이 초안만 생성합니다. | 1회 |
| `/breeder review --auto <request>` | 로컬 규칙으로 검토 여부를 결정합니다. 300자 이하의 한 줄 문장 변환 요청은 검토를 생략하고, 숫자·코드·제약 조건이 있거나 불확실하면 검토를 실행합니다. | 1–3회 |
| `/breeder review --compare <request>` | 전체 검토를 실행하고 같은 초안 기준으로 조건부 경로와 결과를 비교합니다. | 2–3회 |
| `/breeder review confirm <code>` | 대기 중인 검토 요청을 확인하고 실행합니다. | 미리보기 표시 기준 |
| `/breeder review cancel` | 대기 중이거나 실행 중인 검토 요청을 취소합니다. | 0회 |
| `/breeder review --rate <code> <rating>` | 비교 결과를 `both`, `full`, `auto`, `neither`로 평가합니다(답변이 같으면 `both` 또는 `neither`만 허용). | 0회 |
| `/breeder review --draft <code> <pass\|fail>` | 전체 검토가 수정까지 진행했고 `--auto`도 검토를 실행한 경우 수정 전 초안을 별도로 평가합니다. | 0회 |
| `/breeder review --stats` | 현재 세션과 프로젝트의 완료된 비교 통계, 사용자 평가, 최근 중단 실행을 출력합니다. | 0회 |
| `/breeder review --clear` | 현재 세션과 프로젝트에 저장된 비교 및 중단 통계를 지웁니다. | 0회 |

### Settings 패널

**Settings → Breeder**에서 다음 항목을 확인합니다.

- 현재 세션에 마지막으로 적용된 시스템 지시(최대 100개 세션까지 메모리에 보관)
- 번들 기본 지시 및 세션별 작업·목표 설정(변경 사항은 다음 대화 턴부터 적용)
- 현재 세션과 프로젝트의 검토 비교 기록(한 번에 10건씩 표시) 및 평가 기능

Settings에서 비교 기록을 조회하거나 평가할 때는 모델을 호출하지 않으며, 답변 원문을 Settings 화면으로 전송하지 않습니다.

### 독립 실행형 UI 및 CLI

`bun run ui`(또는 `Breeder.cmd` / `Breeder.sh`)를 실행하면 독립 실행형 로컬 관리자를 시작할 수 있습니다.

| 명령 | 용도 |
| --- | --- |
| `bun run build` | 플러그인 번들과 클라이언트 스크립트를 `dist/`에 빌드합니다. |
| `bun run doctor` | QuickJS WASM 격리를 점검하고 오프라인 재생 과제 1건을 실행합니다. |
| `bun run benchmark` | 오프라인 픽스처 벤치마크(`scripts/benchmark.ts`)를 실행합니다. |
| `bun run benchmark:policies` | 저장소 버그 수정 과제에서 프롬프트 및 도구 일괄 호출 정책을 비교합니다. |
| `bun run benchmark:repository` | 고정된 Git 회귀 과제에서 설계 비교 정책을 벤치마크합니다. |
| `bun run evolve:tools` | 도구 사용 정책 변형을 평가합니다. |
| `bun run evolve:design` | 구현 전 단일 설계와 A/B 설계 비교를 평가합니다. |
| `bun run evolve:adaptive` | 과제 복잡도에 따라 격리 프로브로 설계 비교 경로를 분기합니다. |
| `bun run check:release` | `VERSION`, 번들 카탈로그 무결성, 아카이브 포함 파일, 오프라인 로딩을 검증합니다. |

벤치마크와 진화 스크립트는 기본적으로 오프라인 재생만 수행합니다. 실제 API 실행에는 `DEEPSEEK_API_KEY`, `--approve-paid`, `--max-cost <USD>`가 필요합니다. `benchmark:policies`와 `benchmark:repository`는 저장소 발췌 소스를 전송하기 전에 `--approve-sources <suite-hash>`도 요구합니다.

## 번들 기본 지시

`src/default-catalog.json`에는 `deepseek-v4.1-flash-1214`용 검증된 `general` 지시 1건(`doc:baseline:~planning3`)이 포함되어 있습니다.

> Preserve existing behavior; make the smallest change and emit minimal output.

| 지표 (18개 paired task) | 기준(Baseline) | 후보(Candidate) |
| --- | --- | --- |
| 통과 | 18 / 18 | 18 / 18 |
| 총 토큰 | 9,245 | 7,424 |
| 소요 시간 | 28,451 ms | 25,476 ms |

## 개인정보 및 제한 사항

- **모델 조건**: 대화창 검토는 `deepseek-account` 공급자에서 DeepSeek V4.1 Flash 1214로 확인된 모델(고정 ID `deepseek-v4.1-flash-1214` 또는 `DeepSeek-V4.1-Flash`·`1214` 메타데이터가 있는 `deepseek-flash` 별칭)만 허용하며, 고정 ID를 우선 선택합니다.
- **요청 범위**: 검토 요청은 4,000자 이하로 제한됩니다. 검토는 이전 대화나 프로젝트 파일을 읽지 않고 파일을 수정하거나 테스트를 실행하지 않습니다. 요청과 초안이 모델로 전송되며, 수정 시 검토 의견도 함께 전송됩니다. 수정본은 다시 검토하지 않습니다.
- **메모리 보관**: 요청 텍스트와 답변은 통계에 저장되지 않습니다. 완료된 비교와 중단 실행 기록은 최대 100개 세션·프로젝트 조합(각각 최신 100건)까지 메모리에만 보관되며 종료 시 사라집니다.
- **지표 및 과금**: 중단되거나 실패한 호출은 토큰·시간 평균에서 제외되지만, 이미 시작된 호출은 계정 사용량을 차감할 수 있습니다. 성공률은 직접 평가한 항목만 계산합니다. 두 경로가 같은 답변을 만들면 결과를 재사용합니다.
- **자동 승인 없음**: 키워드 규칙은 휴리스틱이라 실제 난이도와 다를 수 있습니다. 이 플러그인은 답변 품질을 자동으로 채점하거나 배포 정책을 승인하지 않습니다.
