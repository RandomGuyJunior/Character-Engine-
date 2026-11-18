/** Binary max-heap. Used only for runnable operations, not the entire operation history. */
export class BinaryHeap<T> {
  private a:T[]=[];
  constructor(private readonly above:(a:T,b:T)=>boolean){}
  get size(){return this.a.length;}
  peek():T|undefined{return this.a[0];}
  push(v:T){const a=this.a;let i=a.length;a.push(v);while(i>0){const p=(i-1)>>1;if(!this.above(v,a[p]))break;a[i]=a[p];i=p;}a[i]=v;}
  pop():T|undefined{const a=this.a;if(!a.length)return undefined;const first=a[0],last=a.pop()!;if(a.length){let i=0;while(true){const l=i*2+1,r=l+1;if(l>=a.length)break;let best=l;if(r<a.length&&this.above(a[r],a[l]))best=r;if(!this.above(a[best],last))break;a[i]=a[best];i=best;}a[i]=last;}return first;}
  clear(){this.a.length=0;}
}
