import {stopReason, type StopReason} from '../src/review-budget'
import {randomUUID} from 'node:crypto'
export type Progress=(phase:string,task:string,cost:number)=>void
export class RaceJob {
  readonly id=randomUUID()
  private stopped=false
  private current={phase:'준비',task:'',cost:0}
  private result?:unknown
  private failure?:string
  private reason?:StopReason
  running=true
  constructor(readonly scope:string){}
  async run(start:(progress:Progress)=>Promise<unknown>){
    try {
      this.result=await start((phase,task,cost)=>{
        if(this.stopped) throw Error('실험을 중지했어요.')
        this.current={phase,task,cost}
      })
    } catch(error){
      this.reason = this.stopped ? 'cancelled' : stopReason(error)
      this.failure=error instanceof Error?error.message:'실험 실패'}
    finally{this.running=false}
  }
  status(scope:string,id:string,cancel=false){
    if(this.scope!==scope||this.id!==id) throw Error('Unknown job')
    if(cancel&&this.running) this.stopped=true
    return {id,...(this.reason ? {reason:this.reason} : {}),running:this.running,...this.current,stopping:this.stopped,result:this.result,failure:this.failure}
  }
}
