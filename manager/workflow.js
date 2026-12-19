export function workflowPanel({ $, api, bind, toast, download, t, reviewRestore, rate }) {
  const call = (operation, input, approval, sources) => api('workflow', { operation, input, approval, sources })
  const runs = $('wfRuns')
  const output = $('wfResult')
  const form = $('wfConfig')
  const names = {
    A:t('기본'), B:t('기존 지침'), C:t('선발 지침'), D:t('공정만'), E:t('전체 조합'),
    F:t('비교 기본'), G:t('비교 전체'), H:t('반복 샘플'), I:t('무작위 후보'), J:t('단일 검토')
  }
  let account=false
  async function loadModels(){
    const view=generation
    $('wfRace').disabled=true
    $('accountState').textContent=t('계정 모델 확인 중')
    try{
      const models=await api('accountModels')
      if(view!==generation) return
      if(!models.length) throw Error(t('사용 가능한 모델이 없어요. 하네스 로그인 상태를 확인하세요.'))
      for(const id of ['accountWorker','accountFrontier']){
        const picker=$(id)
        const last=picker.value
        picker.replaceChildren(...models.map(model=>new Option(model,model)))
        if(models.includes(last)) picker.value=last
        else picker.selectedIndex=id==='accountWorker'?0:Math.min(1,models.length-1)
      }
      $('wfFlash').replaceChildren(...models.filter(m=>/flash/i.test(m)&&!/pro/i.test(m)).map(m=>new Option(m,m)))
      $('accountState').textContent=t('DeepSeek 계정 연결 · 모델 ')+models.length+t('개')
      $('wfRace').disabled=false
    }catch(error){
      if(view===generation) $('accountState').textContent=error.message
    }
  }
  bind('accountRefresh',loadModels)
  let timer, polling = false, disposed = false
  let currentJob
  let generation=0
  $('wfCancel').onclick=()=>call('cancel',{id:currentJob}).catch(error=>toast(error.message,'error'))
  function monitor(id) {
    currentJob=id
    $('wfRace').disabled=true
    $('wfCancel').hidden=false
    resume()
  }
  function resume() {
    clearTimeout(timer)
    if (disposed || polling || !currentJob || document.hidden || $('workspace').hidden || $('workflow').hidden) return
    void poll(currentJob, generation)
  }
  async function poll(id, view) {
    polling = true
    try {
        const state=await call('poll',{id})
        if(view!==generation) return
        $('wfProgress').textContent=[state.phase,state.task,account?state.cost+t(' 토큰'):'$'+state.cost.toFixed(5),state.stopping?t('중지 요청됨'):''].join(' ')
        if(!state.running) {
          currentJob = undefined
          await list(state.result?.id)
          if (view !== generation) return
          if(state.failure) throw Error(state.failure)
          const report = state.result.scores ? await call('report',{id:state.result.id}) : state.result
          if (view !== generation) return
          render(report)
          toast(state.result.stopped?t('중간 검증 실패'):t('경쟁 완료'),state.result.stopped?'error':'')
          return
        }
    } catch (error) {
      if (view === generation) toast(error.message, 'error')
    } finally {
      polling = false
      if (view !== generation) return resume()
      if (currentJob) {
        timer = setTimeout(resume, 750)
      } else {
        $('wfRace').disabled=false
        $('wfCancel').hidden=true
        $('wfProgress').textContent=''
      }
    }
  }
  let demo = true
  const suite=$('wfSuite')
  const reviewMode=$('wfReview')
  const reviewNames={quality:t('품질'),economy:t('가성비'),balanced:t('균형'),family:t('유형별'),evidence:t('공개 검사 전용')}
  const policy=$('wfPolicy')
  policy.onchange=()=>{
    $('wfTolerance').hidden=policy.value!=='balanced'
    $('wfFloor').hidden=policy.value!=='economy'
  }
  function releaseFields(){
    const enabled=!suite.value && $('wfRelease').value==='savings'
    $('wfRelease').disabled=!!suite.value
    $('wfMarginBox').hidden=form.elements.margin.disabled=!enabled
    $('wfRequiredBox').hidden=form.elements.requiredTasks.disabled=!enabled
    if(enabled) form.elements.final.checked=true
    form.elements.final.disabled=enabled || suite.value==='expanded'
  }
  $('wfRelease').onchange=releaseFields
  function displaySuite(){
    $('wfEvolution').hidden=suite.value!=='adaptive'
    $('wfSaveBox').hidden=$('wfContinueBox').hidden=demo
    const rounds=Number($('wfRounds').value)
    $('wfReviewBox').hidden=suite.value!=='adaptive'
    const project=suite.value==='project'
    $('wfProjectBox').hidden=!project
    $('wfSelection').hidden=project||suite.value==='adaptive'
    const diagnostic=project||suite.value==='hard'||suite.value==='adaptive'
    form.hidden=demo || diagnostic
    releaseFields()
    $('wfDiagnostic').hidden=demo || !diagnostic
    $('wfFlashPicker').hidden=!account
    $('wfPrice').hidden=account
    $('wfDiagnosticInfo').textContent=(account?t('계정 Flash'):t('deepseek-flash · 100만 토큰당 입력 $0.30, 출력 $1.20'))+
      (project?t(' · 탐색, 중간 검증, 독립 평가 과제 필수'):suite.value==='hard'?t(' · 후보 16개, 30과제 × 5개 공정 × 2회'):t(' · 조건 51개 · 최대 ')+rounds+t('세대 탐색 최대 ')+(24*rounds)+t('건 · 중간 검증 8건 · 검사 생성 ')+rounds+t('회 · 독립 30과제 × 4회 · ')+(reviewMode.value?t('선택 정책 실행'):t('첫 풀이 공유')))+t(' · 배포 제외')
    $('wfMode').hidden=diagnostic && !demo
  }
  $('wfRounds').oninput=displaySuite
  let restoredId=''
  $('wfContinue').onchange=async()=>{
    const id=$('wfContinue').value,view=generation
    restoredId=''
    $('wfRemaining').textContent=''
    if(!id) return
    try{
      const saved=await call('resumeInfo',{id})
      if(view!==generation||id!==$('wfContinue').value) return
      if(saved.account!==account) throw Error(saved.account?t('계정 모드로 전환하세요.'):t('API 키 모드로 전환하세요.'))
      if(account){
        $('wfFlash').value=saved.model
        if(!$('wfFlash').value) throw Error(t('저장된 계정 모델을 사용할 수 없어요.'))
      }else $('wfBudget').value=saved.cost
      $('wfSave').checked=true
      $('wfRounds').value=saved.generations
      reviewMode.value=saved.policy??''
      $('wfLimit').value=saved.requests
      $('wfRemaining').textContent=t('완료 ')+saved.completed+t('건 · 남은 요청 ')+saved.remaining+t('회')+
        (saved.remainingUsd==null?'':t(' · 잔여 USD ')+saved.remainingUsd.toFixed(6))
      displaySuite()
      restoredId=id
    }catch(error){
      if(view===generation&&id===$('wfContinue').value) toast(error.message,'error')
    }
  }
  reviewMode.onchange=displaySuite
  suite.onchange=displaySuite
  let failedTask
  bind('wfFailure',async ()=>{
    if (!failedTask) return
    const bundle=failedTask.schema===5
    const request=bundle?{failedBundle:failedTask}:{cases:[{...failedTask,split:'discovery'}]}
    const {approval,added}=await api('import',request)
    if (!added) return toast(t('이미 등록된 사례입니다.'),'info')
    if (!confirm(t('파일과 정답을 로컬 탐색 사례에 저장할까요? 향후 실험에 사용됩니다. ')+(bundle?failedTask.task.id:failedTask.task))) return
    await api('import',{...request,approval})
    failedTask=undefined
    $('wfFailure').hidden=true
    toast(t('탐색 사례를 저장했어요. 배포 전 다시 검증하세요.'))
  })
  function selectSeed(key,id) {
    form.elements.seedKey.value=key
    form.elements.seedId.value=id
    form.scrollIntoView()
  }
  bind('wfSeeds',async()=>{
    const seeds=await call('seeds')
    const picker=$('wfSeedList')
    picker.replaceChildren(new Option(seeds.length?t('공정 선택'):t('검증된 기록 없음'),''),...seeds.map(({model,rate,id},i)=>new Option(model+' · '+(100*rate).toFixed(1)+'% · '+id.slice(0,8),String(i))))
    picker.onchange=()=>{
      const seed=seeds[picker.value]
      if(seed) selectSeed(seed.key,seed.id)
    }
  })
  async function list(selected = runs.value) {
    const { key, runs: ids, archived=[], stopped=[], diagnostics=[], releases=[], deployment, pending, adaptivePending=[], environment } = await call('status')
    restoredId=''
    $('wfRemaining').textContent=''
    $('wfContinue').replaceChildren(new Option(t('새 실험'),''),...adaptivePending.map(id=>new Option(id,id)))
    $('wfResume').replaceChildren(new Option(t('새 실험'),''),...pending.map(id=>new Option(id,id)))
    $('wfKey').textContent = environment.platform+' · Bun '+environment.bun+t(' · 하네스 ')+(environment.desktop?t('감지'):t('미감지'))+' · Docker '+(environment.docker?t('감지'):t('미감지'))+t(' · 프로젝트 키 ')+key
    runs.replaceChildren(...ids.map(id => new Option((archived.includes(id)?'v2 · ':stopped.includes(id)?t('중간 탈락 · '):releases.includes(id)?t('정책 재검증 · '):diagnostics.includes(id)?t('진단 · '):'')+id, id)))
    if (!ids.length) runs.add(new Option(t('저장된 기록 없음'), ''))
    if (ids.includes(selected)) runs.value = selected
    for (const id of ['wfReport','wfDeploy','wfExport']) $(id).disabled = !ids.length
    const base=$('wfBase')
    function clearDiff(){
      if(!$('wfComparison').hidden) output.textContent=''
      $('wfComparison').hidden=true
    }
    base.onchange=clearDiff
    runs.onchange=()=>{
      clearDiff()
      $('wfValidate').disabled=archived.includes(runs.value)||!diagnostics.includes(runs.value)
      $('wfReplay').disabled=archived.includes(runs.value)||!diagnostics.includes(runs.value)
      $('wfDeploy').disabled=!ids.length || archived.includes(runs.value) || stopped.includes(runs.value) || diagnostics.includes(runs.value)
      const previous=base.value
      const options=ids.filter(id=>!releases.includes(id)&&!releases.includes(runs.value)&&id!==runs.value && archived.includes(id)===archived.includes(runs.value) && !stopped.includes(id) && diagnostics.includes(id)===diagnostics.includes(runs.value))
      base.replaceChildren(...options.map(id=>new Option(id,id)))
      if(options.includes(previous)) base.value=previous
      base.disabled=$('wfDiff').disabled=!options.length || stopped.includes(runs.value)
    }
    runs.onchange()
    $('wfDeployment').textContent = deployment?.percent ? deployment.id + ' · ' + deployment.percent + t('% 적용') : t('적용 중인 공정 없음')
    $('wfRecheck').textContent=t('재검증 후보로 선택')
    const advice=deployment?.advice??[]
    $('wfRecheck').hidden=!deployment?.recheck && !advice.length
    if(advice.length){
      $('wfDeployment').textContent+=t(' · 재평가 권장 · ')+advice.join(' · ')
      $('wfRecheck').onclick=()=>selectSeed(key,deployment.id)
    }
    if(deployment?.recheck){
      $('wfDeployment').textContent+=t(' · 재검증 필요 · ')+deployment.recheck.reason
      $('wfRecheck').onclick=()=>selectSeed(key,deployment.recheck.id)
    }
    if(deployment?.projectSource && deployment.recheck){
      $('wfRecheck').onclick=()=>{
        runs.value=deployment.projectSource
        runs.onchange()
        suite.value='project'
        displaySuite()
        $('wfFresh').focus()
      }
    }
    $('wfPrevious').hidden = !deployment?.percent || !deployment.previous?.percent ||
      deployment.blockedRuns?.includes(deployment.previous.id)
    const groups = new Map()
    let excluded = 0
    for (const sample of deployment?.samples ?? []) {
      if (!sample.model || !sample.taskType || sample.taskType === 'project' || !sample.graphHash ||
          typeof sample.passed !== 'boolean') {
        excluded++
        continue
      }
      const key = JSON.stringify([sample.model,sample.taskType,sample.graphHash])
      const row = groups.get(key) ?? { sample, passed:0, total:0 }
      row.total++
      if (sample.passed) row.passed++
      groups.set(key,row)
    }
    const panel = $('wfOutcomes')
    panel.replaceChildren()
    for (const {sample,passed,total} of groups.values()) {
      const line = document.createElement('p')
      line.textContent = [t('공정 실행'),sample.model,sample.taskType,sample.graphHash.slice(0,8),
        t('자동 검사 성공률') + ' ' + rate(passed,total),
        total < 5 && t('표본 부족 · 재평가 권장')].filter(Boolean).join(' · ')
      panel.append(line)
    }
    if (excluded) panel.append(t('비교 제외') + ' · ' + excluded)
    $('wfRollback').disabled = !deployment?.percent
    const auto=$('wfAutoRoute')
    auto.onchange=()=>{
      const available=auto.checked || !!deployment?.percent
      for(const option of $('wfAction').options) option.disabled=option.value!=='verify'&&!available
      if(!available) $('wfAction').value='verify'
    }
    auto.onchange()
  }
  function lineage(search){
    if(!search.history?.some(row=>row.score.regressions!=null)) return []
    const number=hash=>search.history.findIndex(row=>row.hash===hash)+1
    const lines=[t('첫 후보 대비 퇴행 · 선발 후보 ')+number(search.winner.hash)+t(' · 경쟁력 유지 후보 ')+search.frontier.map(number).join(', ')]
    for(const [i,row] of search.history.entries()){
      if(!row.inheritance && !row.score.regressions) continue
      const parents=row.inheritance?.map(source=>t('후보 ')+number(source.parent)+t('의 ')+(source.branch+1)+t('번 경로'))
      lines.push(t('후보 ')+(i+1)+t(' · 퇴행 ')+row.score.regressions+t('건')+(row.score.pruned?t(' (중간 집계)'):'')+
        (parents?t(' · 교배 ')+parents.join(' + '):''))
    }
    return lines
  }
  function policyLabel(selection){
    if(selection?.mode==='balanced') return t('균형 · 최고 성공률 대비 ')+selection.percent+t('%p 이내')
    if(selection?.mode==='economy') return t('절약 · 최소 성공률 ')+selection.percent+'%'
    return t('품질 우선')
  }
  function budgetLabel(execution,usage){
    const {budget,mode,limits}=execution
    const money=value=>'$'+Number(value.toPrecision(12))
    const scope=limits.scope==='shared'?t('전체 공유'):budget.pools+t('개 역할 합계')
    if(usage) return scope+t(' · 요청 ')+usage.calls+'/'+budget.requests+t('회 · ')+usage.tokens+t(' 토큰')+
      (budget.usd==null?'':t(' · 추정 비용 ')+money(usage.usd)+' / '+money(budget.usd))
    const range=budget.range
    return scope+t(' · 최대 ')+budget.requests+t('회 · ')+
      (mode==='account'?t('DeepSeek 계정 사용량 차감 가능 · API 키 전환 없음'):t('추정 상한 ')+money(budget.usd))+
      (range?t('\n예상 요청 ')+range.minimum+'~'+range.maximum+t('회')+(budget.requests<range.maximum?t(' · 수정 횟수에 따라 중단될 수 있어요.'):''):'')
  }
  function render(result) {
    $('wfComparison').hidden=true
    const usageLine=result.plan?.execution?.budget && result.usage && !result.plan.offline && !result.summary?.offline
      ? budgetLabel(result.plan.execution,result.usage) : ''
    const labels={restored:t('재개 전 누적'),discovery:t('탐색'),screen:t('중간 검증'),holdout:t('독립 평가')}
    const stageLines=usageLine?Object.entries(result.stages??{}).map(([stage,row])=>
      labels[stage]+' · '+row.calls+t('회 · ')+row.tokens+t(' 토큰')+(row.usd==null?'':' · $'+row.usd.toFixed(6))):[]
    if(result.format==='breeder-project-release-v1'){
      $('wfTable').hidden=true
      const s=result.summary
      const line=(name,row)=>name+' · '+row.passed+'/'+s.count+t(' 통과 · 성공당 ')+(row.perPass?.toFixed(1)??'—')+t(' 토큰')+
        (result.usage.usd==null||row.costPerPass==null?'':t(' · 성공당 $')+row.costPerPass.toFixed(6))
      output.textContent=[s.eligible?t('재검증 통과 · 적용 승인 필요'):t('재검증 미통과'),
        line(t('기존 공정'),s.baseline),line(t('프로젝트 정책'),s.candidate),
        t('개선 ')+s.wins+t('건 · 퇴행 ')+s.losses+t('건 · 통과 조건은 개선 5건 이상, 퇴행 0건'),
        t('원본 ')+result.plan.source,usageLine].join('\n')
      return
    }
    if(result.format==='breeder-project-v1'){
      $('wfTable').hidden=true
      const pack=result.package
      const v=pack.validation
      output.textContent=[result.plan.offline?t('오프라인 · 현재 파일 검증'):t('프로젝트 맞춤 검토'),
        reviewNames[pack.policy.mode]+t(' · 비활성 패키지 · 배포 제외'),
        t('탐색 ')+result.discovery.length+t('건 · 중간 검증 ')+result.screen.length+t('건'),
        t('독립 평가 ')+v.count+t('건 · 초안 통과 ')+v.baseline+t('건 · 최종 통과 ')+v.passed+t('건 · 검토 ')+v.reviews+t('회'),
        t('정책 ')+JSON.stringify(pack.policy.gate),t('패키지 ')+pack.digest,usageLine,...stageLines].join('\n')
      return
    }
    if(result.format==='breeder-screening-v1'){
      $('wfTable').hidden=true
      output.textContent=[t('중간 검증 ')+result.screening.passed+'/'+result.screening.evaluated+t(' 통과 · 독립 평가 미실행 · 배포 제외'),
        usageLine||t('오프라인 연습'),...stageLines,t('탈락 원인'),JSON.stringify(result.screening.failures,null,2)].join('\n')
      return
    }
    if(result.format==='breeder-diagnostic-v1'){
      $('wfTable').hidden=true
      const {plan,search,spend,result:data}=result
      const lines=[(plan.offline?t('오프라인 연습 · 실제 성능 제외'):plan.model)+t(' · 진단 전용 · 배포 제외'),
        usageLine || t('총 ')+spend.requests+t('회 · ')+spend.tokens+t(' 토큰')+(plan.offline||plan.config.account?'':t(' · 추정 $')+spend.cost.toFixed(6))]
      lines.push(...stageLines)
      function show(label,passed,count,tokens,reviews){
        lines.push(label+' · '+passed+'/'+count+' ('+(100*passed/count).toFixed(1)+'%)'+
          (plan.offline?'':t(' · 평균 ')+Math.round(tokens/count)+t(' 토큰'))+(reviews==null?'':t(' · 검토 ')+reviews+t('회')))
      }
      if(plan.suite==='adaptive'){
        lines.push(data.conditions?t('평가 조건 지문 ')+data.conditions.digest.slice(0,12):t('이전 기록 · 평가 조건 지문 없음'))
        if(plan.generations) lines.push(search.generations.length+'/'+plan.generations+t('세대 · 탐색 ')+search.trainingCount+t('건')+(result.resumed?t(' · 재개 완료'):''))

        if(search.stop){
          const stop=search.stop
          if(stop.skipped) lines.push(t('2세대 연속 탐지 개선 정체 · ')+stop.skipped+t('세대 생략')+
            (plan.offline?'':t(' · 요청 ')+stop.minimum+'~'+stop.maximum+t('회 절약 예상')+
              (stop.estimatedTokens==null?'':t(' · 약 ')+stop.estimatedTokens+t(' 토큰'))))
          const reason={coverage:t('추가 탐지'),explore:t('탐색 유지'),overlap:t('중복'),limit:t('상한'),falseAlarm:t('오탐')}
          for(const g of search.generations){
            lines.push(g.generation+t('세대 · 선발 / 최근 6개 · 탐지 ')+g.validation.hits+' / '+g.recent.hits+
              t(' · 오탐 ')+g.validation.falseAlarms+' / '+g.recent.falseAlarms)
            for(const d of g.decisions) lines.push((d.retained?t('유지 '):t('제외 '))+d.family+' '+JSON.stringify(d.input)+
              ' · '+reason[d.reason]+t(' · 검사 ')+d.tested+t(' · 탐지 ')+d.hits+t(' · 고유 ')+d.unique+t(' · 오탐 ')+d.falseAlarms+t(' · 복구 동반 ')+d.recovered)
          }
        }
        const rule=g=>g.evidenceOnly?t('공개 검사 실패만'):(g.probes?t('확장 공개 검사 실패 또는 '):'')+t('기본 검사 실패 또는 출력 ')+g.length+t('토큰 이상 또는 분기 ')+g.branches+t('개 이상')
        if(plan.policy){
          const row=data.conditional
          const pack=search.pack.policy
          lines.push(reviewNames[plan.policy]+t(' 공정 실행 · ')+rule(pack.gate))
          for(const [name,gate] of Object.entries(pack.families)) lines.push(name+' · '+rule(gate))
          show(t('독립 평가'),row.passed,data.count,row.tokens,row.reviews)
          lines.push(t('검토 생략 ')+(data.count-row.reviews)+t('회 · 추가 수정 ')+row.repairs+t('회'))
          if(!plan.offline) lines.push(t('독립 평가 ')+row.tokens+t(' 토큰 · 모델 호출 ')+(data.count+row.reviews+row.repairs)+t('회'))
          output.textContent=lines.join('\n')
          return
        }
        lines.push(t('품질 기준 · ')+rule(search.gate),
          t('중간 검증 ')+search.validation.passed+'/'+(search.validationCount??4)+t(' · 같은 첫 풀이를 공유한 비교'))
        for(const g of search.generations??[]) lines.push(g.generation+t('세대 · 탐색 ')+g.samples+t('건 · 생성 검사 실패 ')+g.detected+t('건 · ')+rule(g.gate))
        for(const [label,row] of [[t('첫 풀이'),data.base],[t('상시 검토'),data.always],[t('조건부 검토'),data.conditional]])
          show(label,row.passed,data.count,row.tokens,row.reviews)
        if(data.economy){
          lines.push(t('탐색 공동 1위 ')+search.ties+t('개 · 중간 검증으로 동점 비교'),
            t('가성비 기준 · ')+rule(search.economyGate))
          show(t('가성비 공정'),data.economy.passed,data.count,data.economy.tokens,data.economy.reviews)
          if(!plan.offline){
            const perPass=r=>r.passed?Math.round(r.tokens/r.passed)+t(' 토큰'):t('계산 불가')
            lines.push(t('성공당 사용량 · 품질 ')+perPass(data.conditional)+t(' · 가성비 ')+perPass(data.economy))
          }
        }
        if(data.balanced && data.byFamily){
          lines.push(t('균형 기준 · 최고 대비 ')+search.margin+t('%p 이내 · ')+rule(search.balancedGate))
          show(t('균형 공정'),data.balanced.passed,data.count,data.balanced.tokens,data.balanced.reviews)
          show(t('유형별 공정'),data.byFamily.passed,data.count,data.byFamily.tokens,data.byFamily.reviews)
          const labels={numeric:t('수열'),text:t('문자열'),graph:t('그래프'),events:t('이벤트 처리')}
          for(const [key,g] of Object.entries(search.families)) lines.push(labels[key]+' · '+rule(g))
        }
        if(data.legacy){
          show(t('기존 25개 중 최선'),data.legacy.passed,data.count,data.legacy.tokens,data.legacy.reviews)
          if(!plan.offline) lines.push(t('기존 조건 대비 통과 변화 ')+(data.conditional.passed-data.legacy.passed)+t('건 · 토큰 변화 ')+(data.conditional.tokens-data.legacy.tokens))
        }
        if(data.revisions){
          const r=data.revisions
          lines.push(t('상시 검토 단계 · 부분 응답 ')+r.partial+t('회 · 변경 없음 ')+r.unchanged+t('회 · 회귀 복원 ')+r.restored+t('회 · 잘못된 수정 거부 ')+r.invalid+t('회'))
        }
        if(data.evidence){
          const row=data.evidence
          show(t('실행 검사 기반 검토'),row.passed,data.count,row.tokens,row.reviews)
          for(const [label,d] of [[t('기존'),data.detection.legacy],...(data.detection.chosen?[[t('선발 조건'),data.detection.chosen]]:[]),[t('실행 검사'),data.detection.evidence]])
            lines.push(label+t(' · 첫 풀이 오류 탐지 ')+d.detected+t('건 · 누락 ')+d.missed+t('건 · 정답 검토 ')+d.unnecessary+t('건 · 복구 ')+d.recovered+t('건 · 훼손 ')+d.damaged+t('건'))
          const names={evolved:t('생성 검사'),example:t('공개 예시'),preservation:t('null 보존'),helper:t('보조 함수'),file:t('파일 누락·미변경'),throw:t('예외'),invalid:t('실행 불가'),format:t('반환 형식'),boundary:t('경계값')}
          lines.push(t('검토 사유별 건수 (중복 가능)'),Object.entries(data.counts).map(([k,n])=>names[k]+' '+n).join(' · ')||t('없음'))
        }
      }else{
        lines.push(policyLabel(plan.selection),...lineage(search.result),t('선발 공정 ')+JSON.stringify(search.result.winner.genome))
        lines.push(t('중간 검증 ')+(search.screening?t('통과'):t('실패')))
        const prompts=data.genome.prompts
        const labels=[t('기본'),t('강화 지침'),prompts.at(-1)?t('선발 지침'):t('추가 지침 없음'),prompts.some(Boolean)?t('공정만'):t('선발 공정과 동일'),t('선발 공정')]
        labels.forEach((label,i)=>{
          const rows=data.rows.filter(r=>r.arm==='ABCDE'[i])
          const tokens=rows.flatMap(r=>r.steps).reduce((n,s)=>n+(s.usage?s.usage.inputTokens+s.usage.outputTokens:0),0)
          show('ABCDE'[i]+' '+label,rows.filter(r=>r.passed).length,rows.length,tokens)
        })
      }
      output.textContent=lines.join('\n')
      return
    }
    const summary = result.summary ?? result
    $('wfTable').hidden = !summary.scores
    if (summary.scores) {
      $('wfScores').replaceChildren(...summary.scores.map(({ id, rate, perSuccess, regression, latency, tokensPerPass }) => {
        const tr = document.createElement('tr')
        const paired=summary.paired?.find(row=>row.id===id)
        const interval=paired?.ci95?paired.ci95.map(n=>(n*100).toFixed(1)).join(' ~ ')+'%p':'—'
        const model = result.rows?.find(row => row.arm === id)?.model
        for (const value of [id + ' · ' + names[id], model ?? '—', (rate*100).toFixed(1)+'%', summary.offline ? '—' : perSuccess?.toFixed(6) ?? '—',regression==null?'—':(100*regression).toFixed(1)+'%',latency?Math.round(latency.p95):'—',tokensPerPass?.toFixed(1)??'—',id==='A'?t('기준'):interval]) {
          tr.insertCell().textContent = value
        }
        return tr
      }))
    }
    const experiment=result.plan?.experiment
    output.textContent = result.summary ? [
      ...(experiment?[t('v3 · 후보 ')+experiment.candidate+t(' · 기준 ')+experiment.baselines.join(', ')+' · '+experiment.tasks.length+t('과제 × ')+experiment.repeats+t('회')]:[]),
      summary.offline ? t('오프라인 · 실제 성능 측정 제외') : (summary.account?t('DeepSeek 계정'):t('API 키'))+t(' · 격차 해소율 ') + (summary.gap?.closed == null ? t('계산 불가') : (summary.gap.closed*100).toFixed(1)+'%'),
      ...(usageLine?[usageLine,...stageLines]:[]),
      ...(result.plan?.extended?[t('확장 평가 100개 · 배포 제외')]:[]),
      ...(summary.savings?[
        t('토큰 절감형 · ')+(summary.savings.eligible?t('배포 검토 가능'):t('판정 보류'))+t(' · 독립 과제 ')+summary.savings.tasks+t('개'),
        ...summary.savings.reasons,
        ...summary.savings.comparisons.map(c=>c.arm+t(' 대비 성공률 차이 ')+(100*c.mean).toFixed(2)+t('%p · 95% 동시 하한 ')+(100*c.lower).toFixed(2)+t('%p · 토큰 절감 ')+(c.saved==null?t('측정 불가'):(100*c.saved).toFixed(1)+'%'))
      ]:[]),
      policyLabel(result.plan?.selection),...lineage(result.search),
      ...(summary.shared && !summary.offline && (!usageLine || summary.shared.calls) ? [
        (usageLine?t('독립 실행 비교'):t('누적 사용량 ')+(summary.account?summary.spent+t(' 토큰'):'$'+summary.spent.toFixed(6)))+
        t(' · 탐색 공유 ')+summary.shared.calls+t('회 · 독립 실행 추정 ')+(summary.account?(summary.spent+summary.shared.tokens)+t(' 토큰'):'$'+(summary.spent+summary.shared.usd).toFixed(6))] : []),
      ...result.search.history.map((h,i)=>t('후보 ')+(i+1)+' · '+h.score.passed+t('건 성공 · ')+(h.score.pruned?t('조기 종료'):summary.offline?h.score.cost+t('단계'):summary.account?h.score.cost+t(' 토큰'):'$'+h.score.cost.toFixed(6))),
      ...(result.transfer?[t('이전 과제 성공률 ')+(result.transfer.previousRate*100).toFixed(1)+t('% · 새 과제 ')+(result.transfer.currentRate*100).toFixed(1)+t('% · 모델 변경 ')+(result.transfer.changedModel?t('있음'):t('없음'))]:[]),
      ...summary.scores.map((s,i)=>s.id+t(' · 상한 초과 ')+(s.exhausted??0)+t('회 · 기본 A 대비 동등성 ')+(summary.paired?.[i]?.equivalent?t('확인'):t('미확인'))),
      ...result.search.effects.map(e=>t('제거 시 성공 건수 변화 ')+(-e.passes)+(summary.account?t(' · 토큰 변화 '):t(' · 비용 변화 '))+(-e.cost).toFixed(5)),
      t('선발 공정과 단계 제거 효과'),
      JSON.stringify({winner:result.search.winner,effects:result.search.effects,screening:result.screening}, null, 2)
    ].join('\n') : JSON.stringify(result,null,2)
  }
  async function execute(operation, input = {}) {
    const status = $('status')
    const previous = status.textContent
    status.textContent = t('공정 처리 중')
    try {
      let result = await call(operation,input)
      if (result.signature) {
        const { plan,signature } = result
        const usesAccount=plan.config?.account||plan.account
        if(['deploy','run','compare'].includes(operation) && !!usesAccount!==account) throw Error(t('선택한 실험의 실행 환경으로 전환하세요.'))
        const transmit = ['run','compare'].includes(operation) || (operation === 'race' && plan.custom)
        if (transmit && !confirm(t('과제 지시문과 예시, 파일, 중간 결과를 선택한 모델 공급자에 전송할까요?'))) return
        const label = operation==='race' ? budgetLabel(plan.execution) :
          usesAccount && ['run','compare'].includes(operation)
          ? t('DeepSeek 계정 사용량 차감 가능 · 최대 ')+plan.requests*(plan.reviewer?2:1)+t('회 · API 키 전환 없음') :
          ['run','compare'].includes(operation) ? t('유료 과제 실행 · 합계 상한 $')+plan.cost*(plan.reviewer?2:1) : operation === 'deploy' ? t('공정 적용 ') + plan.percent + '%' : t('v3 공정과 과제 사본 저장 · 배포 비활성')
        const routing=plan.route?t('분류 ')+plan.route.inferred+t(' · 선택 ')+plan.route.scope+' · '+(plan.compare?t('비교'):plan.candidate?t('선발 공정'):t('기본 공정'))+'\n':''
        if (!confirm(routing + label + '\n' + JSON.stringify(plan,null,2))) return
        result = await call(operation,input,signature,transmit)
      }
      if(result.job) {
        monitor(result.job)
        return
      }
      if (operation==='run') {
        const answer=input.task.schema===5?input.task.evaluation.answer:input.task.answer
        failedTask=result.passed===false&&answer?input.task:undefined
        $('wfFailure').hidden=!failedTask
      }
      await list(result.id)
      if(operation==='run' && !result.projectSource && result.route && (result.recheck || result.advice?.length)){
        $('wfRecheck').hidden=false
        $('wfRecheck').textContent=result.route.scope+t(' 공정을 재검증 후보로 선택')
        $('wfRecheck').onclick=()=>selectSeed(result.route.key,result.id)
      }
      if (result.scores) render(await call('report',{id:result.id}))
      else if (['run','compare','verify','demo','sandbox'].includes(operation) || result.stopped) render(result)
      toast(result.stopped ? t('중간 검증 실패로 경쟁 중지') : t('공정 처리 완료'),result.stopped?'error':'')
    } finally { status.textContent = previous }
  }
  form.onsubmit = event => event.preventDefault()
  bind('wfDemo',()=>execute('demo'))
  bind('wfRace',async ()=>{
    const mode=['adaptive','project'].includes(suite.value)?'quality':policy.value
    const field=mode==='balanced'?$('wfDelta'):$('wfMinimum')
    if(mode!=='quality' && !field.reportValidity()) return
    const selection=mode==='quality'?{mode}:{mode,percent:+field.value}
    if(suite.value && suite.value!=='expanded'){
      const adaptive=suite.value==='adaptive'
      if(adaptive && !$('wfRounds').reportValidity()) return
      const generations=adaptive?Number($('wfRounds').value):undefined
      const resume=adaptive&&!demo?$('wfContinue').value||undefined:undefined
      if(resume&&resume!==restoredId) throw Error(t('재개 설정을 먼저 확인하세요.'))
      const checkpoint=adaptive&&($('wfSave').checked||!!resume)||undefined
      const project=suite.value==='project'
      const cases=project&&$('wfProjectCases').files.length?await file('wfProjectCases'):undefined
      const policy=project?$('wfProjectPolicy').value:adaptive?reviewMode.value||undefined:undefined
      if(demo) return execute('race',{cases,generations,selection,policy,suite:suite.value,simulate:$('simulate').checked})
      if(!$('wfLimit').reportValidity() || (!account && !$('wfBudget').reportValidity())) return
      if(account && !$('wfFlash').value) throw Error(t('계정에서 사용 가능한 Flash 모델이 없어요.'))
      return execute('race',{cases,resume,generations,selection,policy,suite:suite.value,config:{checkpoint,account,model:account?$('wfFlash').value:'deepseek-flash',
        requests:+$('wfLimit').value,cost:account?undefined:+$('wfBudget').value}})
    }
    if (demo) return execute('race',{selection,suite:suite.value,simulate:$('simulate').checked})
    if (!form.reportValidity()) return
    const fields = Object.fromEntries(new FormData(form))
    const savings=fields.release==='savings'?{margin:+fields.margin,required:fields.requiredTasks.split(',').map(s=>s.trim()).filter(Boolean)}:undefined
    const role = name => account
      ? {provider:'deepseek-account',model:$(name==='worker'?'accountWorker':'accountFrontier').value,inputPrice:0,outputPrice:0}
      : ({provider:fields[name+'Provider'],model:fields[name+'Model'],inputPrice:+fields[name+'Input'],outputPrice:+fields[name+'Output']})
    const seed = fields.seedKey || fields.seedId ? {key:fields.seedKey.trim(),id:fields.seedId.trim()} : undefined
    return execute('race',{selection,suite:suite.value,resume:$('wfResume').value||undefined,config:{
      account:account||undefined,controls:!!fields.controls,caps:fields.calls||fields.tokens||fields.usd||fields.ms?{calls:+fields.calls||12,tokens:+fields.tokens||undefined,usd:+fields.usd||undefined,ms:+fields.ms||undefined}:undefined,
      reviewer:fields.review?role(fields.review):undefined,optimizer:fields.optimizer?role(fields.optimizer):undefined,
      parallel:+fields.parallel,image:fields.image.trim()||undefined,shareDraft:fields.shareDraft?true:undefined,checkpoint:!!fields.checkpoint,worker:role('worker'),frontier:role('frontier'),requests:+fields.requests,cost:account?undefined:+fields.cost,candidates:+fields.candidates,seed,savings,final:!!savings||!!fields.final}})
  })
  async function file(id) {
    const item = $(id).files[0]
    if (!item || item.size>1048576) throw Error(t('1MiB 이하 JSON 파일을 선택하세요.'))
    return JSON.parse(await item.text())
  }
  bind('wfDiff',async()=>{
    const base=$('wfBase').value,id=runs.value,view=generation
    const result=await call('diff',{base,id})
    if(view!==generation || base!==$('wfBase').value || id!==runs.value) return
    $('wfTable').hidden=true
    $('wfChanges').replaceChildren(...result.rows.map(({label,base,current,delta})=>{
      const tr=document.createElement('tr')
      const format=n=>n.toLocaleString('ko-KR',{maximumFractionDigits:6})
      for(const value of [label,format(base),format(current),(delta>0?'+':'')+format(delta)+(label.endsWith('(%)')?'%p':'')]){
        const cell=document.createElement('td')
        cell.textContent=value
        tr.append(cell)
      }
      return tr
    }))
    $('wfComparison').hidden=false
    const lines=[t('전체 사용량에는 모든 실험군이 포함돼요.')+(result.restored?t(' 재개 기록은 단계별 비교에서 제외해요.'):'')]
    const tasks=result.tasks
    if(tasks){
      lines.push(t('독립 과제 · 개선 ')+tasks.improved+t('개 · 악화 ')+tasks.regressed+t('개 · 동일 ')+tasks.unchanged+t('개'))
      for(const row of tasks.changes){
        lines.push((row.delta<0?t('악화'):t('개선'))+' · '+row.task+t(' · 통과 ')+row.base+'/'+tasks.repeats+' → '+row.current+'/'+tasks.repeats)
      }
      const efficiency=result.efficiency
      if(efficiency){
        lines.push(result.suite==='adaptive'?t('조건부 정책 토큰 · 반복 합계'):t('선발 공정 E 토큰 · 반복 합계'))
        if(efficiency.excluded) lines.push(t('기록 부족 또는 예산 초과로 ')+efficiency.excluded+t('개 과제 제외'))
        for(const row of efficiency.details){
          lines.push(row.task+' · '+row.base+' → '+row.current+t(' 토큰 (')+(row.delta>0?'+':'')+row.delta+t(') · 통과 ')+row.baseWins+' → '+row.current+t('회'))
        }
      }
    }else lines.push(t('과제별 결과가 없는 조건부 검토 기록은 합계만 비교해요.'))
    output.textContent=lines.join('\n')
  })
  bind('wfReplay',async()=>{
    const id=runs.value,view=generation
    const result=await call('replay',{id})
    if(view!==generation||id!==runs.value) return
    $('wfComparison').hidden=true
    $('wfTable').hidden=true
    const labels={...reviewNames,always:t('상시 검토'),never:t('검토 생략')}
    const lines=[t('독립 평가 기록 재계산 · 추가 호출 없음 · 배포 제외'),
      t('기준 ')+labels[result.baseline]+' · '+result.count+t('건 · ')+(result.mode==='offline'?t('오프라인 연습'):t('기록 기반 추정'))]
    if(result.legacy) lines.push(t('이전 버전 기록 · 재평가 지문 없음'))
    for(const {policy,covered,totals,missing} of result.scores){
      if(!totals){
        lines.push(labels[policy]+' · '+covered+'/'+result.count+t('건 확인 · 미관측 ')+missing.length+t('건으로 집계 제외'))
        continue
      }
      const {passed,reviews,tokens,usd,improved,regressed}=totals
      lines.push(labels[policy]+t(' · 통과 ')+passed+'/'+result.count+t(' · 검토 ')+reviews+t('회 · 개선 ')+improved+t('건 · 퇴행 ')+regressed+t('건')+
        (tokens===null?'':' · '+tokens.toLocaleString()+t(' 토큰'))+(usd===null?'':' · $'+usd.toFixed(5)))
    }
    output.textContent=lines.join('\n')
  })
  bind('wfReport',async ()=>render(await call('report',{id:runs.value})))
  bind('wfMigrate',()=>execute('migrate'))
  bind('wfRefresh',()=>list())
  bind('wfExport',async ()=>download(await call('report',{id:runs.value}),runs.value+'.json'))
  bind('wfValidate',async ()=>{
    if(suite.value!=='project'){
      suite.value='project'
      displaySuite()
      $('wfLimit').focus()
      throw Error(t('프로젝트 맞춤 검토의 모델과 실행 상한을 확인한 뒤 재검증하세요.'))
    }
    if(!$('wfFresh').files.length) throw Error(t('새 독립 과제 JSON을 선택하세요.'))
    if(!$('wfLimit').reportValidity() || (!account && !$('wfBudget').reportValidity())) return
    const revalidate=runs.value
    const cases=await file('wfFresh')
    return execute('race',{suite:'project',revalidate,cases,config:{account,
      model:account?$('wfFlash').value:'deepseek-flash',requests:+$('wfLimit').value,cost:account?undefined:+$('wfBudget').value}})
  })
  bind('wfDeploy',()=>execute('deploy',{id:runs.value}))
  async function restore(previous) {
    const input = {review:true,previous}
    const {plan,signature} = await call('rollback',input)
    if (!reviewRestore(plan.current,plan.next)) return
    await call('rollback',input,signature)
    await list()
    toast(t('공정 처리 완료'))
  }
  bind('wfRollback',()=>restore(false))
  bind('wfPrevious',()=>restore(true))
  bind('wfRun',async ()=>{
    const prompt=$('wfRequest').value.trim()
    const task=$('wfTask').files.length?await file('wfTask'):{
      schema:4,task:'session-'+crypto.randomUUID(),family:'session',split:'discovery',prompt,
      files:{[$('wfName').value.trim()]:$('wfSource').value},
      ...($('wfPublic').value.trim()?{publicProbes:JSON.parse($('wfPublic').value)}:{}),
      example:JSON.parse($('wfExample').value),checks:JSON.parse($('wfChecks').value)
    }
    if(task.flow){
      if($('wfAction').value!=='verify') throw Error(t('사용자 그래프는 오프라인 검증만 지원해요.'))
      return execute('verify',task)
    }
    if (task.schema!==5 && $('wfRequest').value.trim()) task.prompt=$('wfRequest').value.trim()
    await execute($('wfAction').value,{task,auto:$('wfAutoRoute').checked})
  })
  bind('wfHarbor',async()=>render(await call('harbor',await file('wfReward'))))
  bind('wfSandbox',async ()=>{
    const patch = await file('wfPatch')
    if (confirm(t('로컬 Docker 이미지에서 평가할까요?\n')+patch.image)) await execute('sandbox',patch)
  })
  function reset() {
    generation++
    clearTimeout(timer)
    currentJob = undefined
  }
  async function load(scope, jobId) {
    failedTask=undefined
    $('wfFailure').hidden=true
    reset()
    const view = generation
    $('wfRace').disabled=false
    $('wfCancel').hidden=true
    $('wfProgress').textContent=''
    demo = scope.demo
    account=scope.account
    if(account && !form.elements.optimizer.value) form.elements.optimizer.value='worker'
    $('wfAccount').hidden=!account
    form.querySelector('.split').hidden=account
    for(const field of form.querySelectorAll('.split input,.split select,[name=usd],[name=cost]')) {
      field.disabled=account
      if(['usd','cost'].includes(field.name)) field.parentElement.hidden=account
    }
    if(account) await loadModels()
    $('wfMock').hidden=!demo
    form.hidden = $('wfLive').hidden = demo
    $('wfMode').textContent = demo ? t('고정 정답으로 실행 · 유료 호출 없음') : account?t('계정 사용량이 차감될 수 있어요. 요청 수는 역할별로 제한하며 후보 비용은 토큰으로 비교해요.'):t('입력한 요청 수와 금액은 각 역할에 따로 적용됩니다.')
    displaySuite()
    $('wfProjectCases').value = $('wfFresh').value = $('wfPublic').value = $('wfTask').value = $('wfPatch').value = output.textContent = ''
    $('wfTable').hidden = true
    await list('')
    if (jobId && view === generation) monitor(jobId)
  }
  return { load, reset, resume, dispose() { disposed = true; reset() } }
}
