window.__ModuleLoader__.load({
  id: 'dsh-breeder',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const dictionaries = {
      "en": {
        "singleRun": "Draft only",
        "failedRuns": "Interrupted runs",
        "suggestAuto": "Conditional review recommended for rated short transformations",
        "singleHint": "Draft only, without extra review.",
        "sessionOnly": "This conversation only",
        "taskChoice": "Task type",
        "automatic": "Automatic",
        "quality": "Quality",
        "balanced": "Balanced",
        "economy": "Economy",
        "objective": "Optimization goal",
        "pickStrategy": "Instruction",
        "bugfix": "Bug fix",
        "feature": "Feature",
        "refactor": "Refactoring",
        "docs": "Documentation",
        "sameWinner": "All goals recommend the same instruction.",
        "manualChoice": "Selected for this conversation",
        "general": "General",
        "verifiedModel": "Validated model",
        "samples": "Independent tasks",
        "winsDelta": "Successful tasks (baseline → candidate)",
        "tokenDelta": "Total tokens (baseline → candidate)",
        "instructionText": "Instruction",
        "reportId": "Validation report",
        "elapsed": "Total time in ms (baseline → candidate)",
        "shared": "Automatically apply built-in instructions across projects",
        "override": "This project",
        "inherit": "Use shared setting",
        "yes": "On",
        "no": "Off",
        "restore": "Restore recommended settings",
        "restoreHint": "Reset automatic instructions to on for all inheriting projects and remove this project override. Keep approvals and experiment consent.",
        "preview": "Preview using the last model",
        "unknownModel": "Model unknown until the first turn",
        "unknownTask": "Task not yet known",
        "scopeProject": "Project scope",
        "scopeTask": "Task scope",
        "rollback": "Previous rollback preserved",
        "goal": "Custom goal takes priority",
        "unmatched": "No compatible instruction",
        "stale": "Settings changed. Refresh before saving.",
        "experiment": "Live experiment takes priority",
        "approved": "Approved strategy takes priority",
        "match": "Matching built-in instruction",
        "nextTurn": "Next turn",
        "noCalls": "No extra model calls for automatic instructions.",
        "off": "Built-in instructions disabled",
        "compatible": "Use a matching built-in instruction if eligible",
        "forbidden": "Only the owner can access settings.",
        "offline": "Settings connection unavailable. Run /breeder doctor.",
        "missing": "Project session unavailable. Reopen it and refresh.",
        "recent": "Last observed instruction",
        "baseline": "Default",
        "default": "Built-in instructions",
        "project": "Project approval",
        "policy": "Per-model approval",
        "compare": "Live comparison",
        "route": "Apply comparison result",
        "both": "Both succeeded",
        "full": "Full review only succeeded",
        "auto": "Conditional review only succeeded",
        "neither": "Both failed",
        "heading": "Review comparisons in this session",
        "code": "Comparison code",
        "fullTokens": "Full-review tokens",
        "autoTokens": "Conditional tokens",
        "rating": "Rating",
        "same": "Identical",
        "pending": "Unrated",
        "prev": "Previous",
        "next": "Next",
        "error": "Could not read project settings. Check the session and refresh.",
        "enable": "Automatically apply compatible built-in defaults",
        "after": "Changes take effect from the next conversation turn.",
        "last": "Last system instruction",
        "none": "No instruction was observed in this session.",
        "policies": "Bundled default instructions",
        "empty": "No built-in instructions are included in this version.",
        "review": "Text review",
        "normal": "<request> Drafts with the account Flash 1214 model, reviews the draft after confirmation and revises only when needed. Up to 3 calls.",
        "simple": "<request> Short single-line transformations use 1 call. Check the selection reason before running.",
        "paired": "<request> Compares answers and usage for both methods on the same draft. Up to 3 calls.",
        "stats": "View comparison statistics and user ratings for the current session.",
        "manage": "Manage experiments and approval policies with /breeder commands in the conversation.",
        "busy": "Working…",
        "refresh": "Refresh",
        "open": "Open a project session first.",
        "noData": "This session's project has no completed comparisons.",
        "completed": "Completed comparisons",
        "rated": "Rated",
        "identical": "Identical answers",
        "success": "User-rated success rate",
        "meanCalls": "Mean calls",
        "meanTokens": "Mean tokens",
        "meanTime": "Mean time (ms)",
        "always": "Always review",
        "conditional": "Conditional review",
        "actual": "Actually used tokens",
        "saved": "Estimated tokens saved with conditional selection",
        "method": "Review method"
      },
      "ko": {
        "singleRun": "초안만",
        "failedRuns": "중단된 실행",
        "suggestAuto": "평가된 짧은 변환에는 조건부 검토를 권장합니다",
        "singleHint": "추가 검토 없이 초안만 생성합니다.",
        "sessionOnly": "이 대화에서만",
        "taskChoice": "작업 유형",
        "automatic": "자동",
        "quality": "품질",
        "balanced": "균형",
        "economy": "절약",
        "objective": "최적화 목표",
        "pickStrategy": "지침",
        "bugfix": "버그 수정",
        "feature": "기능 추가",
        "refactor": "리팩터링",
        "docs": "문서화",
        "sameWinner": "모든 목표가 동일한 지침을 추천합니다.",
        "manualChoice": "이 대화에서 선택됨",
        "general": "일반",
        "verifiedModel": "검증된 모델",
        "samples": "독립 검증 과제 수",
        "winsDelta": "성공한 과제 (기준 → 후보)",
        "tokenDelta": "총 토큰 (기준 → 후보)",
        "instructionText": "지침 원문",
        "reportId": "검증 보고서",
        "elapsed": "총 시간(ms) (기준 → 후보)",
        "shared": "공통 설정 · 내장 지침 자동 적용",
        "override": "이 프로젝트",
        "inherit": "공통 설정 따르기",
        "yes": "켜짐",
        "no": "꺼짐",
        "restore": "권장 설정 복원",
        "restoreHint": "공통 자동 적용을 켜고 이 프로젝트는 공통 설정을 따르게 합니다. 승인과 실험 동의는 유지됩니다.",
        "preview": "최근 모델 기준 미리보기",
        "unknownModel": "첫 대화 후 모델을 확인할 수 있어요.",
        "unknownTask": "작업 유형 미정",
        "scopeProject": "프로젝트 범위",
        "scopeTask": "작업 범위",
        "rollback": "이전 롤백 보존됨",
        "goal": "사용자 지정 목표 우선",
        "unmatched": "호환되는 지침 없음",
        "stale": "설정이 변경되었습니다. 저장하기 전에 새로 고침하세요.",
        "experiment": "실시간 실험 우선",
        "approved": "승인된 전략 우선",
        "match": "일치하는 기본 제공 지침",
        "nextTurn": "다음 대화 설정",
        "noCalls": "자동 지침은 모델을 추가로 호출하지 않아요.",
        "off": "내장 지침 비활성화됨",
        "compatible": "조건에 맞는 경우 일치하는 내장 지침 사용",
        "forbidden": "소유자만 설정에 접근할 수 있습니다.",
        "offline": "설정에 연결할 수 없어요. /breeder doctor 명령을 실행하세요.",
        "missing": "프로젝트 세션을 사용할 수 없습니다. 다시 열고 새로 고침하세요.",
        "recent": "최근 적용 기록",
        "baseline": "기본",
        "default": "내장 지시",
        "project": "프로젝트 승인",
        "policy": "모델별 승인",
        "compare": "실시간 비교",
        "route": "비교 결과 적용",
        "both": "둘 다 성공",
        "full": "전체 리뷰만 성공",
        "auto": "조건부 리뷰만 성공",
        "neither": "둘 다 실패",
        "heading": "이 세션의 리뷰 비교",
        "code": "비교 코드",
        "fullTokens": "전체 리뷰 토큰",
        "autoTokens": "조건부 토큰",
        "rating": "평점",
        "same": "동일",
        "pending": "평점 없음",
        "prev": "이전",
        "next": "다음",
        "error": "프로젝트 설정을 읽을 수 없어요. 세션을 확인하고 새로 고쳐 주세요.",
        "enable": "호환되는 내장 기본값 자동 적용",
        "after": "변경 사항은 다음 대화 턴부터 적용돼요.",
        "last": "마지막 시스템 지시",
        "none": "이 세션에서는 지시가 관찰되지 않았어요.",
        "policies": "번들된 기본 지시",
        "empty": "이 버전에는 내장 지시가 포함되어 있지 않아요.",
        "review": "텍스트 리뷰",
        "normal": "<request> 계정의 Flash 1214 모델로 초안을 만들고, 확인 후 초안을 리뷰하며, 필요할 때만 수정해요. 최대 3회 호출.",
        "simple": "<request> 짧은 한 줄 변환은 1회 호출을 사용해요. 실행하기 전에 선택 이유를 확인해 주세요.",
        "paired": "<request> 같은 초안에 대해 두 방법의 답변과 사용량을 비교해요. 최대 3회 호출.",
        "stats": "현재 세션의 비교 통계와 사용자 평점을 확인해요.",
        "manage": "대화 안에서 /breeder 명령으로 실험과 승인 정책을 관리해요.",
        "busy": "작업 중…",
        "refresh": "새로 고침",
        "open": "먼저 프로젝트 세션을 열어 주세요.",
        "noData": "이 세션의 프로젝트에는 완료된 비교가 없어요.",
        "completed": "완료된 비교",
        "rated": "평점 매김",
        "identical": "동일한 답변",
        "success": "사용자 평점 성공률",
        "meanCalls": "평균 호출 수",
        "meanTokens": "평균 토큰",
        "meanTime": "평균 시간(ms)",
        "always": "항상 리뷰",
        "conditional": "조건부 리뷰",
        "actual": "실제 사용한 토큰",
        "saved": "조건부 선택으로 절약한 예상 토큰",
        "method": "리뷰 방법"
      },
      "zh-Hans": {
        "singleRun": "仅草稿",
        "failedRuns": "已中断的运行",
        "suggestAuto": "对于已评分的简短转换，建议进行条件审查",
        "singleHint": "仅草稿，无额外审查。",
        "sessionOnly": "仅此对话",
        "taskChoice": "任务类型",
        "automatic": "自动",
        "quality": "质量",
        "balanced": "均衡",
        "economy": "经济",
        "objective": "优化目标",
        "pickStrategy": "指令",
        "bugfix": "错误修复",
        "feature": "功能",
        "refactor": "重构",
        "docs": "文档",
        "sameWinner": "所有目标都推荐相同的指令。",
        "manualChoice": "已为此对话选择",
        "general": "通用",
        "verifiedModel": "已验证模型",
        "samples": "独立任务",
        "winsDelta": "成功任务数（基线 → 候选）",
        "tokenDelta": "总令牌数（基线 → 候选）",
        "instructionText": "指令",
        "reportId": "验证报告",
        "elapsed": "总耗时（毫秒）（基线 → 候选）",
        "shared": "在所有项目中自动应用内置指令",
        "override": "此项目",
        "inherit": "使用共享设置",
        "yes": "开启",
        "no": "关闭",
        "restore": "恢复推荐设置",
        "restoreHint": "将所有继承项目中的自动指令重置为开启，并移除此项目的覆盖设置。保留审批和实验同意。",
        "preview": "使用上一个模型预览",
        "unknownModel": "在首次对话回合前模型未知",
        "unknownTask": "任务尚不可知",
        "scopeProject": "项目范围",
        "scopeTask": "任务范围",
        "rollback": "已保留之前的回滚",
        "goal": "自定义目标优先",
        "unmatched": "没有兼容的指令",
        "stale": "设置已更改。保存前请刷新。",
        "experiment": "实时实验优先",
        "approved": "已批准的策略优先",
        "match": "匹配的内置指令",
        "nextTurn": "下一轮",
        "noCalls": "自动指令不会额外调用模型。",
        "off": "内置指令已禁用",
        "compatible": "符合条件时使用匹配的内置指令",
        "forbidden": "只有所有者可以访问设置。",
        "offline": "设置连接不可用。请运行 /breeder doctor。",
        "missing": "项目会话不可用。请重新打开并刷新。",
        "recent": "最近观察到的指令",
        "baseline": "默认",
        "default": "内置指令",
        "project": "项目批准",
        "policy": "按模型批准",
        "compare": "实时比较",
        "route": "应用比较结果",
        "both": "两者均成功",
        "full": "仅完整审查成功",
        "auto": "仅条件审查成功",
        "neither": "两者均失败",
        "heading": "本次会话中的审查比较",
        "code": "比较代码",
        "fullTokens": "完整审查令牌数",
        "autoTokens": "条件审查令牌数",
        "rating": "评分",
        "same": "相同",
        "pending": "未评分",
        "prev": "上一页",
        "next": "下一页",
        "error": "无法读取项目设置。请检查会话并刷新。",
        "enable": "自动应用兼容的内置默认值",
        "after": "更改从下一个对话轮次起生效。",
        "last": "最后系统指令",
        "none": "本次会话中未观察到指令。",
        "policies": "捆绑的默认指令",
        "empty": "此版本未包含内置指令。",
        "review": "文本审查",
        "normal": "<request> 使用账户的 Flash 1214 模型起草，确认后审查草稿，并仅在需要时修订。最多 3 次调用。",
        "simple": "<request> 短单行转换使用 1 次调用。运行前请检查选择原因。",
        "paired": "<request> 在同一草稿上比较两种方法的答案和用量。最多 3 次调用。",
        "stats": "查看当前会话的比较统计和用户评分。",
        "manage": "通过对话中的 /breeder 命令管理实验和审批策略。",
        "busy": "处理中…",
        "refresh": "刷新",
        "open": "请先打开一个项目会话。",
        "noData": "本次会话的项目没有已完成的比较。",
        "completed": "已完成的比较",
        "rated": "已评分",
        "identical": "答案相同",
        "success": "用户评分的成功率",
        "meanCalls": "平均调用次数",
        "meanTokens": "平均令牌数",
        "meanTime": "平均时间 (ms)",
        "always": "始终审查",
        "conditional": "条件审查",
        "actual": "实际使用的令牌数",
        "saved": "条件选择估计节省的令牌数",
        "method": "审查方法"
      },
      "hi": {
        "singleRun": "केवल ड्राफ़्ट",
        "failedRuns": "बाधित रन",
        "suggestAuto": "रेटेड लघु रूपांतरणों के लिए सशर्त समीक्षा की सिफ़ारिश की जाती है",
        "singleHint": "केवल ड्राफ़्ट, अतिरिक्त समीक्षा के बिना।",
        "sessionOnly": "केवल इस बातचीत में",
        "taskChoice": "कार्य प्रकार",
        "automatic": "स्वचालित",
        "quality": "गुणवत्ता",
        "balanced": "संतुलित",
        "economy": "किफ़ायती",
        "objective": "अनुकूलन लक्ष्य",
        "pickStrategy": "निर्देश",
        "bugfix": "बग फ़िक्स",
        "feature": "सुविधा",
        "refactor": "रीफ़ैक्टरिंग",
        "docs": "दस्तावेज़ीकरण",
        "sameWinner": "सभी लक्ष्य एक ही निर्देश की सिफारिश करते हैं।",
        "manualChoice": "इस बातचीत के लिए चयनित",
        "general": "सामान्य",
        "verifiedModel": "सत्यापित मॉडल",
        "samples": "स्वतंत्र कार्य",
        "winsDelta": "सफल कार्य (आधार → उम्मीदवार)",
        "tokenDelta": "कुल टोकन (आधार → उम्मीदवार)",
        "instructionText": "निर्देश",
        "reportId": "सत्यापन रिपोर्ट",
        "elapsed": "कुल समय (ms) (आधार → उम्मीदवार)",
        "shared": "सभी प्रोजेक्टों में अंतर्निहित निर्देश स्वतः लागू करें",
        "override": "यह प्रोजेक्ट",
        "inherit": "साझा सेटिंग का उपयोग करें",
        "yes": "चालू",
        "no": "बंद",
        "restore": "अनुशंसित सेटिंग्स पुनर्स्थापित करें",
        "restoreHint": "सभी इनहेरिट करने वाले प्रोजेक्टों के लिए स्वचालित निर्देशों को चालू पर रीसेट करें और इस प्रोजेक्ट का ओवरराइड हटाएँ। स्वीकृतियाँ और प्रयोग की सहमति बनाए रखें।",
        "preview": "अंतिम मॉडल से पूर्वावलोकन करें",
        "unknownModel": "पहले टर्न तक मॉडल अज्ञात",
        "unknownTask": "कार्य अभी अज्ञात है",
        "scopeProject": "प्रोजेक्ट दायरा",
        "scopeTask": "कार्य दायरा",
        "rollback": "पिछला रोलबैक सुरक्षित रखा गया",
        "goal": "कस्टम लक्ष्य प्राथमिकता पर",
        "unmatched": "कोई संगत निर्देश नहीं",
        "stale": "सेटिंग्स बदल गई हैं। सहेजने से पहले रीफ़्रेश करें।",
        "experiment": "लाइव प्रयोग प्राथमिकता पर",
        "approved": "स्वीकृत रणनीति प्राथमिकता पर",
        "match": "मिलता-जुलता अंतर्निहित निर्देश",
        "nextTurn": "अगला टर्न",
        "noCalls": "स्वचालित निर्देशों के लिए कोई अतिरिक्त मॉडल कॉल नहीं।",
        "off": "अंतर्निहित निर्देश अक्षम",
        "compatible": "योग्य होने पर मेल खाता अंतर्निहित निर्देश उपयोग करें",
        "forbidden": "केवल मालिक ही सेटिंग्स तक पहुँच सकता है।",
        "offline": "सेटिंग्स कनेक्शन उपलब्ध नहीं है। /breeder doctor चलाएँ।",
        "missing": "प्रोजेक्ट सत्र उपलब्ध नहीं है। इसे फिर से खोलें और रीफ़्रेश करें।",
        "recent": "अंतिम देखा गया निर्देश",
        "baseline": "डिफ़ॉल्ट",
        "default": "बिल्ट-इन निर्देश",
        "project": "प्रोजेक्ट अनुमोदन",
        "policy": "प्रति-मॉडल अनुमोदन",
        "compare": "लाइव तुलना",
        "route": "तुलना परिणाम लागू करें",
        "both": "दोनों सफल",
        "full": "केवल पूर्ण समीक्षा सफल",
        "auto": "केवल सशर्त समीक्षा सफल",
        "neither": "दोनों विफल",
        "heading": "इस सत्र में समीक्षा तुलनाएँ",
        "code": "तुलना कोड",
        "fullTokens": "पूर्ण-समीक्षा टोकन",
        "autoTokens": "सशर्त टोकन",
        "rating": "रेटिंग",
        "same": "समान",
        "pending": "बिना रेटिंग",
        "prev": "पिछला",
        "next": "अगला",
        "error": "प्रोजेक्ट सेटिंग्स पढ़ी नहीं जा सकीं। सत्र जांचें और रीफ़्रेश करें।",
        "enable": "संगत बिल्ट-इन डिफ़ॉल्ट स्वचालित रूप से लागू करें",
        "after": "परिवर्तन अगले बातचीत मोड़ से प्रभावी होंगे।",
        "last": "अंतिम सिस्टम निर्देश",
        "none": "इस सत्र में कोई निर्देश नहीं देखा गया।",
        "policies": "बंडल किए गए डिफ़ॉल्ट निर्देश",
        "empty": "इस संस्करण में कोई बिल्ट-इन निर्देश शामिल नहीं हैं।",
        "review": "टेक्स्ट समीक्षा",
        "normal": "<request> खाते के Flash 1214 मॉडल से ड्राफ्ट बनाता है, पुष्टि के बाद ड्राफ्ट की समीक्षा करता है और केवल आवश्यक होने पर संशोधन करता है। अधिकतम 3 कॉल।",
        "simple": "<request> छोटे एकल-पंक्ति रूपांतरण 1 कॉल का उपयोग करते हैं। चलाने से पहले चयन कारण जांचें।",
        "paired": "<request> उसी ड्राफ्ट पर दोनों विधियों के उत्तर और उपयोग की तुलना करता है। अधिकतम 3 कॉल।",
        "stats": "वर्तमान सत्र के लिए तुलना आँकड़े और उपयोगकर्ता रेटिंग देखें।",
        "manage": "बातचीत में /breeder कमांड से प्रयोग और अनुमोदन नीतियाँ प्रबंधित करें।",
        "busy": "काम कर रहा है…",
        "refresh": "रीफ़्रेश",
        "open": "पहले एक प्रोजेक्ट सत्र खोलें।",
        "noData": "इस सत्र के प्रोजेक्ट में कोई पूर्ण तुलना नहीं है।",
        "completed": "पूर्ण तुलनाएँ",
        "rated": "रेट की गई",
        "identical": "समान उत्तर",
        "success": "उपयोगकर्ता-रेटेड सफलता दर",
        "meanCalls": "औसत कॉल",
        "meanTokens": "औसत टोकन",
        "meanTime": "औसत समय (ms)",
        "always": "हमेशा समीक्षा",
        "conditional": "सशर्त समीक्षा",
        "actual": "वास्तव में उपयोग किए गए टोकन",
        "saved": "सशर्त चयन से अनुमानित बचाए गए टोकन",
        "method": "समीक्षा विधि"
      },
      "es": {
        "singleRun": "Solo borrador",
        "failedRuns": "Ejecuciones interrumpidas",
        "suggestAuto": "Se recomienda revisión condicional para transformaciones breves valoradas",
        "singleHint": "Solo borrador, sin revisión adicional.",
        "sessionOnly": "Solo esta conversación",
        "taskChoice": "Tipo de tarea",
        "automatic": "Automático",
        "quality": "Calidad",
        "balanced": "Equilibrado",
        "economy": "Economía",
        "objective": "Objetivo de optimización",
        "pickStrategy": "Instrucción",
        "bugfix": "Corrección de errores",
        "feature": "Función",
        "refactor": "Refactorización",
        "docs": "Documentación",
        "sameWinner": "Todos los objetivos recomiendan la misma instrucción.",
        "manualChoice": "Seleccionado para esta conversación",
        "general": "General",
        "verifiedModel": "Modelo validado",
        "samples": "Tareas independientes",
        "winsDelta": "Tareas exitosas (base → candidato)",
        "tokenDelta": "Tokens totales (base → candidato)",
        "instructionText": "Instrucción",
        "reportId": "Informe de validación",
        "elapsed": "Tiempo total en ms (base → candidato)",
        "shared": "Aplicar automáticamente las instrucciones integradas en todos los proyectos",
        "override": "Este proyecto",
        "inherit": "Usar configuración compartida",
        "yes": "Activado",
        "no": "Desactivado",
        "restore": "Restaurar la configuración recomendada",
        "restoreHint": "Restablecer las instrucciones automáticas a activado para todos los proyectos que las heredan y eliminar esta anulación del proyecto. Mantener las aprobaciones y el consentimiento de experimentos.",
        "preview": "Vista previa con el último modelo",
        "unknownModel": "Modelo desconocido hasta el primer turno",
        "unknownTask": "Tarea aún desconocida",
        "scopeProject": "Ámbito del proyecto",
        "scopeTask": "Ámbito de la tarea",
        "rollback": "Reversión anterior conservada",
        "goal": "El objetivo personalizado tiene prioridad",
        "unmatched": "Ninguna instrucción compatible",
        "stale": "La configuración cambió. Actualiza antes de guardar.",
        "experiment": "El experimento en vivo tiene prioridad",
        "approved": "La estrategia aprobada tiene prioridad",
        "match": "Instrucción integrada coincidente",
        "nextTurn": "Siguiente turno",
        "noCalls": "No hay llamadas adicionales al modelo para instrucciones automáticas.",
        "off": "Instrucciones integradas deshabilitadas",
        "compatible": "Usar una instrucción integrada coincidente si es elegible",
        "forbidden": "Solo el propietario puede acceder a la configuración.",
        "offline": "Conexión de configuración no disponible. Ejecute /breeder doctor.",
        "missing": "Sesión del proyecto no disponible. Vuelva a abrirla y actualice.",
        "recent": "Última instrucción observada",
        "baseline": "Predeterminado",
        "default": "Instrucciones integradas",
        "project": "Aprobación del proyecto",
        "policy": "Aprobación por modelo",
        "compare": "Comparación en vivo",
        "route": "Aplicar resultado de comparación",
        "both": "Ambos tuvieron éxito",
        "full": "Solo la revisión completa tuvo éxito",
        "auto": "Solo la revisión condicional tuvo éxito",
        "neither": "Ambos fallaron",
        "heading": "Comparaciones de revisión en esta sesión",
        "code": "Código de comparación",
        "fullTokens": "Tokens de revisión completa",
        "autoTokens": "Tokens condicionales",
        "rating": "Valoración",
        "same": "Idéntico",
        "pending": "Sin valorar",
        "prev": "Anterior",
        "next": "Siguiente",
        "error": "No se pudo leer la configuración del proyecto. Verifica la sesión y actualiza.",
        "enable": "Aplicar automáticamente los valores predeterminados integrados compatibles",
        "after": "Los cambios surten efecto desde el siguiente turno de conversación.",
        "last": "Última instrucción del sistema",
        "none": "No se observó ninguna instrucción en esta sesión.",
        "policies": "Instrucciones predeterminadas incluidas",
        "empty": "No se incluyen instrucciones integradas en esta versión.",
        "review": "Revisión de texto",
        "normal": "<request> Crea borradores con el modelo con Flash 1214 de la cuenta, revisa el borrador tras confirmación y revisa solo cuando sea necesario. Hasta 3 llamadas.",
        "simple": "<request> Las transformaciones cortas de una sola línea usan 1 llamada. Comprueba el motivo de la selección antes de ejecutar.",
        "paired": "<request> Compara respuestas y uso de ambos métodos sobre el mismo borrador. Hasta 3 llamadas.",
        "stats": "Ver estadísticas de comparación y valoraciones de usuarios de la sesión actual.",
        "manage": "Gestiona experimentos y políticas de aprobación con comandos /breeder en la conversación.",
        "busy": "Trabajando…",
        "refresh": "Actualizar",
        "open": "Abre primero una sesión de proyecto.",
        "noData": "El proyecto de esta sesión no tiene comparaciones completadas.",
        "completed": "Comparaciones completadas",
        "rated": "Valoradas",
        "identical": "Respuestas idénticas",
        "success": "Tasa de éxito valorada por usuarios",
        "meanCalls": "Llamadas medias",
        "meanTokens": "Tokens medios",
        "meanTime": "Tiempo medio (ms)",
        "always": "Revisión siempre",
        "conditional": "Revisión condicional",
        "actual": "Tokens usados realmente",
        "saved": "Tokens estimados ahorrados con selección condicional",
        "method": "Método de revisión"
      },
      "fr": {
        "singleRun": "Brouillon uniquement",
        "failedRuns": "Exécutions interrompues",
        "suggestAuto": "Révision conditionnelle recommandée pour les transformations courtes notées",
        "singleHint": "Brouillon uniquement, sans révision supplémentaire.",
        "sessionOnly": "Cette conversation uniquement",
        "taskChoice": "Type de tâche",
        "automatic": "Automatique",
        "quality": "Qualité",
        "balanced": "Équilibré",
        "economy": "Économie",
        "objective": "Objectif d'optimisation",
        "pickStrategy": "Instruction",
        "bugfix": "Correction de bug",
        "feature": "Fonctionnalité",
        "refactor": "Refactorisation",
        "docs": "Documentation",
        "sameWinner": "Tous les objectifs recommandent la même instruction.",
        "manualChoice": "Sélectionné pour cette conversation",
        "general": "Général",
        "verifiedModel": "Modèle validé",
        "samples": "Tâches indépendantes",
        "winsDelta": "Tâches réussies (référence → candidat)",
        "tokenDelta": "Jetons totaux (référence → candidat)",
        "instructionText": "Instruction",
        "reportId": "Rapport de validation",
        "elapsed": "Temps total en ms (référence → candidat)",
        "shared": "Appliquer automatiquement les instructions intégrées à tous les projets",
        "override": "Ce projet",
        "inherit": "Utiliser le paramètre partagé",
        "yes": "Activé",
        "no": "Désactivé",
        "restore": "Restaurer les paramètres recommandés",
        "restoreHint": "Rétablir les instructions automatiques sur activé pour tous les projets héritiers et supprimer cette dérogation du projet. Conserver les approbations et le consentement aux expérimentations.",
        "preview": "Aperçu avec le dernier modèle",
        "unknownModel": "Modèle inconnu jusqu'au premier tour",
        "unknownTask": "Tâche encore inconnue",
        "scopeProject": "Portée du projet",
        "scopeTask": "Portée de la tâche",
        "rollback": "Restauration précédente conservée",
        "goal": "L'objectif personnalisé est prioritaire",
        "unmatched": "Aucune instruction compatible",
        "stale": "Les paramètres ont changé. Actualisez avant d'enregistrer.",
        "experiment": "L'expérimentation en direct est prioritaire",
        "approved": "La stratégie approuvée est prioritaire",
        "match": "Instruction intégrée correspondante",
        "nextTurn": "Tour suivant",
        "noCalls": "Aucun appel supplémentaire au modèle pour les instructions automatiques.",
        "off": "Instructions intégrées désactivées",
        "compatible": "Utiliser une instruction intégrée correspondante si éligible",
        "forbidden": "Seul le propriétaire peut accéder aux paramètres.",
        "offline": "Connexion des paramètres indisponible. Exécutez /breeder doctor.",
        "missing": "Session du projet indisponible. Rouvrez-la et actualisez.",
        "recent": "Dernière instruction observée",
        "baseline": "Par défaut",
        "default": "Instructions intégrées",
        "project": "Approbation du projet",
        "policy": "Approbation par modèle",
        "compare": "Comparaison en direct",
        "route": "Appliquer le résultat de la comparaison",
        "both": "Les deux ont réussi",
        "full": "Seule la révision complète a réussi",
        "auto": "Seule la révision conditionnelle a réussi",
        "neither": "Les deux ont échoué",
        "heading": "Comparaisons de révision dans cette session",
        "code": "Code de comparaison",
        "fullTokens": "Jetons de révision complète",
        "autoTokens": "Jetons conditionnels",
        "rating": "Note",
        "same": "Identiques",
        "pending": "Non noté",
        "prev": "Précédent",
        "next": "Suivant",
        "error": "Impossible de lire les paramètres du projet. Vérifiez la session et actualisez.",
        "enable": "Appliquer automatiquement les valeurs par défaut intégrées compatibles",
        "after": "Les modifications prennent effet à partir du tour de conversation suivant.",
        "last": "Dernière instruction système",
        "none": "Aucune instruction n'a été observée dans cette session.",
        "policies": "Instructions par défaut intégrées",
        "empty": "Aucune instruction intégrée n'est incluse dans cette version.",
        "review": "Révision de texte",
        "normal": "<request> Rédige avec le modèle Flash 1214 du compte, révise le brouillon après confirmation et ne corrige que si nécessaire. Jusqu'à 3 appels.",
        "simple": "<request> Les transformations courtes sur une seule ligne utilisent 1 appel. Vérifiez la raison de la sélection avant l'exécution.",
        "paired": "<request> Compare les réponses et l'utilisation des deux méthodes sur le même brouillon. Jusqu'à 3 appels.",
        "stats": "Afficher les statistiques de comparaison et les notes des utilisateurs pour la session en cours.",
        "manage": "Gérer les expériences et les politiques d'approbation avec les commandes /breeder dans la conversation.",
        "busy": "Traitement en cours…",
        "refresh": "Actualiser",
        "open": "Ouvrez d'abord une session de projet.",
        "noData": "Le projet de cette session n'a aucune comparaison terminée.",
        "completed": "Comparaisons terminées",
        "rated": "Notées",
        "identical": "Réponses identiques",
        "success": "Taux de réussite noté par l'utilisateur",
        "meanCalls": "Appels moyens",
        "meanTokens": "Jetons moyens",
        "meanTime": "Temps moyen (ms)",
        "always": "Toujours réviser",
        "conditional": "Révision conditionnelle",
        "actual": "Jetons réellement utilisés",
        "saved": "Jetons économisés estimés avec la sélection conditionnelle",
        "method": "Méthode de révision"
      }
    }
    dictionaries.zh = dictionaries['zh-Hans']
    for (const [language, dict] of Object.entries(dictionaries)) dict.language = language === 'zh' ? 'zh-Hans' : language
    const namespace = 'dsh-breeder'
    function translator(locale) {
      const lookup = locale?.bind(namespace)
      return key => {
        const value = lookup?.(key)
        return value && value !== key ? value : dictionaries.en[key]
      }
    }

    function Summary({ stats, t }) {
      if (!stats?.count) return h('p', null, t('noData'))
      function row(label, values) {
        const rated = values.rated ?? stats.rated
        const rate = rated ? (100 * values.wins / rated).toFixed(1) + '%' : t('pending')
        return h('tr', null, h('th', { scope: 'row' }, t(label)), h('td', null, rate),
          ...['calls', 'tokens', 'ms'].map(key => h('td', { key }, (values[key] / (values.count ?? stats.count)).toFixed(1))))
      }
      const saved = stats.full.tokens - stats.auto.tokens
      return h(React.Fragment, null,
        h('p', null, [t('completed') + ' ' + stats.count, t('rated') + ' ' + stats.rated,
          t('identical') + ' ' + stats.identical].join(' · ')),
        h('table', null,
          h('thead', null, h('tr', null, ...['method', 'success', 'meanCalls', 'meanTokens', 'meanTime']
            .map(key => h('th', { key, scope: 'col' }, t(key))))),
          h('tbody', null, stats.single?.count ? row('singleRun', stats.single) : null, row('always', stats.full), row('conditional', stats.auto))),
        h('p', null, t('actual') + ' ' + stats.full.tokens + ' · ' + t('saved') + ' ' + saved +
          (stats.full.tokens ? ' (' + (100 * saved / stats.full.tokens).toFixed(1) + '%)' : '')))
    }

    function Comparisons({ data, busy, rate, t }) {
      const [page, setPage] = React.useState(0)
      const pages = Math.ceil(data.rows.length / 10)
      const index = Math.min(page, Math.max(0, pages - 1))
      const ratings = ['both', 'full', 'auto', 'neither']
      return h('section', null,
        h('h3', null, t('heading')),
        h(Summary, { stats: data.metrics, t }),
        data.interrupted?.length > 0 && h('p', null, t('failedRuns'), ' · ', data.interrupted.length),
        data.metrics.recommended && h('p', null, t('suggestAuto')),
        pages > 0 && h('table', null,
          h('thead', null, h('tr', null, ...[t('code'), t('fullTokens'), t('autoTokens'), t('rating')].map(label =>
            h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, ...data.rows.slice(index * 10, index * 10 + 10).map(row =>
            h('tr', { key: row.code },
              h('th', { scope: 'row' }, row.code, row.identical && ' · ' + t('same')),
              h('td', null, row.fullTokens), h('td', null, row.autoTokens),
              h('td', null, h('select', {
                'aria-label': row.code + ' ' + t('rating'), disabled: busy, value: row.rating ?? '',
                onChange: event => rate(row, event.target.value),
              }, h('option', { value: '', disabled: true }, t('pending')),
              ...ratings.filter(value => !row.identical || ['both', 'neither'].includes(value))
                .map(value => h('option', { key: value, value }, t(value))))))))),
        pages > 1 && h('nav', null,
          h('button', { disabled: busy || !index, onClick: () => setPage(index - 1) }, t('prev')),
          ' ' + (index + 1) + ' / ' + pages + ' ',
          h('button', { disabled: busy || index + 1 >= pages, onClick: () => setPage(index + 1) }, t('next'))))
    }

    function Policies({ policies, t }) {
      function metric(label, before, after) {
        const delta = after - before
        return h('p', null, t(label), ' · ', before, ' → ', after, ' (', delta > 0 ? '+' : '', delta, ')')
      }
      return h(React.Fragment, null,
        h('h3', null, t('policies')),
        policies.length ? h('ul', null, policies.map(p =>
          h('li', { key: p.model + ':' + p.task },
            h('strong', null, [t('verifiedModel'), p.model, p.task, p.strategy, p.release].join(' · ')),
            h('p', null, t('instructionText'), ' · ', p.instruction),
            h('p', null, t('samples'), ' · ', p.pairedTasks),
            metric('winsDelta', p.baseline.passed, p.candidate.passed),
            metric('tokenDelta', p.baseline.tokens, p.candidate.tokens),
            p.elapsedMs && metric('elapsed', p.elapsedMs.baseline, p.elapsedMs.candidate),
            h('p', null, t('reportId'), ' · ', p.report.slice(0, 12)))))
          : h('p', null, t('empty')))
    }

    function Project({ sessionId, connection, t }) {
      const [state, setState] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const generation = React.useRef(0)
      async function request(payload = { action: sessionId ? 'read' : 'catalog' }) {
        const current = ++generation.current
        setBusy(true)
        setError('')
        try {
          const result = await connection.rpc.call('/dsh-breeder', 'dsh-breeder-settings', { sessionId, language: t('language'), ...payload })
          if (current !== generation.current) return
          if (!result.ok) {
            const code = result.error?.code
            setState(null)
            setError(t(code === 'BREEDER_FORBIDDEN' ? 'forbidden' : code === 'BREEDER_SESSION' ? 'missing' : code === 'BREEDER_STALE' ? 'stale' : 'error'))
            return
          }
          setState(result.value)
        } catch {
          if (current === generation.current) {
            setState(null)
            setError(t('offline'))
          }
        } finally {
          if (current === generation.current) setBusy(false)
        }
      }
      React.useEffect(() => {
        request()
        return () => { generation.current++ }
      }, [sessionId, connection])
      function change(action, enabled) {
        return request({ action, key: state.key, previousShared: state.shared, previousOverride: state.override, enabled })
      }
      const pref = state?.preference ?? {}
      const options = state?.options ?? []
      const manual = options.find(item => item.fingerprint === pref.fingerprint)
      function chooser(label, field, value, entries) {
        return h('p', null, h('label', null, t(label), ' ', h('select', {
          value, disabled: busy,
          onChange: event => request({
            action: 'choose', key: state.key, task: state.fixedTask ? '' : pref.task ?? '',
            goal: pref.goal ?? 'balanced', fingerprint: '', [field]: event.target.value,
          }),
        }, entries.map(([id, name]) => h('option', { key: id, value: id }, name)))))
      }
      const preview = state?.preview
      const last = state?.last
      return h('section', { 'aria-busy': busy },
        h('h2', null, state?.project ?? 'Breeder'),
        error && h('p', { role: 'alert' }, error),
        state && !sessionId && h(Policies, { policies: state.policies, t }),
        state && sessionId && h(React.Fragment, null,
          h('h3', null, t('nextTurn')),
          h('label', null, h('input', {
            type: 'checkbox', checked: state.shared, disabled: busy, onChange: () => change('shared', !state.shared),
          }), ' ' + t('shared')),
          h('p', null, h('label', null, t('override') + ' ', h('select', {
            value: String(state.override), disabled: busy,
            onChange: event => change('override', event.target.value === 'null' ? null : event.target.value === 'true'),
          }, h('option', { value: 'null' }, t('inherit')),
          h('option', { value: 'true' }, t('yes')), h('option', { value: 'false' }, t('no'))))),
          h('button', { type: 'button', disabled: busy || (state.shared && state.override === null && !pref.task && !pref.fingerprint && (!pref.goal || pref.goal === 'balanced')),
            onClick: () => { if (window.confirm(t('restoreHint'))) change('restore') },
          }, t('restore')),
          h('p', null, t(!state.enabled ? 'off' : state.policies.length ? 'compatible' : 'empty')),
          h('h3', null, t('sessionOnly')),
          !state.fixedTask && chooser('taskChoice', 'task', pref.task ?? '',
            ['', 'bugfix', 'feature', 'refactor', 'docs'].map(id => [id, t(id || 'automatic')])),
          options.length > 1 && h(React.Fragment, null,
            chooser('pickStrategy', 'fingerprint', manual?.fingerprint ?? '',
              [['', t('automatic')], ...options.map(p => [p.fingerprint, p.strategy])]),
            !manual && chooser('objective', 'goal', pref.goal ?? 'balanced',
              ['quality', 'balanced', 'economy'].map(id => [id, t(id)])),
            !manual && state.sameWinner && h('p', null, t('sameWinner'))),
          h('h3', null, t('preview')),
          h('p', null, [preview.model ?? t('unknownModel'), preview.task ?? t('unknownTask'),
            t(preview.scope) || preview.scope].join(' · ')),
          preview.model && h('p', null, [t(preview.source), preview.strategy, t(preview.reason)].join(' · ')),
          h('p', null, t('noCalls')),
          h('h3', null, t('recent')),
          h('p', null, last ? [last.model, t(last.source), last.strategy].filter(Boolean).join(' · ')
            : t('none')),
          (state.policies.length > 0 || !state.enabled) && h(Policies, { policies: state.policies, t }),
          state.comparisons && h(Comparisons, {
            data: state.comparisons, busy, t,
            rate: (row, rating) => request({ action: 'rate', key: state.key, code: row.code, previous: row.rating, rating }),
          }),
          h('h3', null, t('review')),
          h('p', null, '/breeder review ' + t('normal')),
          h('p', null, '/breeder review --single ' + t('singleHint')),
          h('p', null, '/breeder review --auto ' + t('simple')),
          h('p', null, '/breeder review --compare ' + t('paired')),
          h('p', null, '/breeder review --stats · ' + t('stats')),
          h('p', null, t('manage'))),
        h('button', { type: 'button', disabled: busy, onClick: () => request() }, busy ? t('busy') : t('refresh')))
    }

    function Workspace({ sessionId, t, connection }) {
      const [manage, setManage] = React.useState(false)
      const language = t('language') || 'en'
      return h(React.Fragment, null,
        h('nav', null,
          h('button', { type: 'button', 'aria-pressed': !manage, onClick: () => setManage(false) }, 'Breeder'),
          h('button', { type: 'button', 'aria-pressed': manage, onClick: () => setManage(true) },
            translate('공정 관리', language))),
        manage ? h(Manager, { sessionId, language, connection }) : h(Project, { sessionId, t, connection }))
    }

    function Manager({ sessionId, language, connection }) {
      const host = React.useRef(null)
      React.useEffect(() => {
        const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' })
        return mountEmbedded(root, language, async data => {
          const result = await connection.rpc.call('/dsh-breeder', 'dsh-breeder-settings', {
            action: 'manager', sessionId, language, data,
          })
          if (!result.ok) throw Error(translate('관리 화면을 열 수 없습니다. Bun 설치와 프로젝트 세션을 확인하세요.', language))
          if (result.value?.error) throw Error(translate(result.value.error, language))
          return result.value
        })
      }, [sessionId, language, connection])
      return h('div', { ref: host })
    }

    function Page({ ctx }) {
      const t = translator(ctx.locale)
      const current = ctx.uiSession.adapter.current
      const sessionId = React.useSyncExternalStore(listener => current.subscribe(listener), () => current.getSnapshot().key)
      return sessionId ? h(Workspace, { key: sessionId, sessionId, t, connection: ctx.connection })
        : h('section', null, h('p', null, t('open')), h(Project, { t, connection: ctx.connection }))
    }

    return {
      inject: ['slots', 'connection', 'uiSession', 'locale'],
      apply(ctx) {
        const platform = window.location?.protocol === 'dsh-app:' ? 'desktop' : 'web'
        async function report(status) {
          if (!ctx.connection) return
          try {
            await ctx.connection.rpc.call('/dsh-breeder', 'dsh-breeder-settings', { action: 'client', platform, status })
          } catch {
            // The settings page retries the connection independently.
          }
        }
        let status = 'loaded'
        try {
          ctx.effect(() => ctx.slots.inject('settings.section', () => {
            try {
              const remove = ctx.slots.register({
                name: 'settings.section', id: 'dsh-breeder', order: 93, locale: namespace, label: () => 'Breeder',
                inject: () => ({ ctx }),
              }, Page)
              status = 'registered'
              void report(status)
              return remove
            } catch (error) {
              status = 'failed'
              void report(status)
              throw error
            }
          }))
          if (status === 'loaded') void report(status)
        } catch (error) {
          if (status !== 'failed') void report('failed')
          throw error
        }
        if (ctx.locale) {
          ctx.effect(() => ctx.locale.register(namespace, dictionaries))
          if (ctx.locale.addLanguage && ctx.locale.getLocale) {
            const known = new Set(ctx.locale.getLocale().locales.map(item => item.id.toLowerCase()))
            for (const [id, label] of Object.entries({ ko: '한국어', hi: 'हिन्दी', es: 'Español', fr: 'Français' })) {
              if (!known.has(id)) ctx.locale.addLanguage({ id, label, fallback: 'en' })
            }
          }
        }
      },
    }
  },
})
