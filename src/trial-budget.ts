import { AsyncLocalStorage } from 'node:async_hooks'
import type { Model } from './arena'
export type Caps={calls:number;tokens?:number;usd?:number;ms?:number}
export class Exhausted extends Error {}
export class ReservationDenied extends Exhausted {}
export class TrialBudget {
  calls=0
  tokens=0
  usd=0
  start=performance.now()
  constructor(readonly caps:Caps,readonly scope='') {
    if(!Number.isSafeInteger(caps.calls)||Object.entries(caps).some(([k,v])=>!['calls','tokens','usd','ms'].includes(k)||!Number.isFinite(v)||v<=0)) throw Error('Invalid trial limits')
  }
  restore(tokens:number,usd:number,elapsed:number){
    this.calls++
    this.tokens+=tokens
    this.usd+=usd
    this.start=Math.min(this.start,performance.now()-elapsed)
  }
  remaining(){return (this.caps.ms??Infinity)-(performance.now()-this.start)}
  reserve(input:number,output:number,model:Model) {
    const usd=(input*model.inputPrice+output*model.outputPrice)/1e6
    if(this.remaining()<=0||this.calls>=this.caps.calls||this.tokens+input+output>(this.caps.tokens??Infinity)||this.usd+usd>(this.caps.usd??Infinity)) throw new ReservationDenied()
    this.calls++
    this.tokens+=input+output
    this.usd+=usd
    return (a:number,b:number)=>{
      this.tokens+=a+b-input-output
      this.usd+=((a-input)*model.inputPrice+(b-output)*model.outputPrice)/1e6
    }
  }
}
export const budgets=new AsyncLocalStorage<TrialBudget>()
