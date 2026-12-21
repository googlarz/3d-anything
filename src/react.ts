'use client';
import {createElement,forwardRef,useEffect,useMemo,useRef,useImperativeHandle,type HTMLAttributes} from 'react';
import {defineThreeDAnything,type ThreeDAnythingElement} from './element.js';
import {enable,type Controller} from './dom.js';

export type ViewerProps=Omit<HTMLAttributes<HTMLElement>,'children'> & {scene?:number};
export const ThreeDAnything=forwardRef<ThreeDAnythingElement,ViewerProps>(
  function ThreeDAnything({scene=0,...props},ref){
    const node=useRef<ThreeDAnythingElement>(null);
    useImperativeHandle(ref,()=>node.current!,[]);
    useEffect(()=>defineThreeDAnything(),[]);
    return createElement('three-d-anything',{...props,ref:node,scene});
  }
);

export function useParallax<T extends HTMLElement=HTMLDivElement>(shared?:Controller){
  const instance=useRef<ReturnType<typeof enable>|null>(null);
  // React assigns the ref on attachment and clears it on detach, even when
  // a child swaps the element without rerendering the hook's owner.
  const ref=useMemo(()=>{
    let node:T|null=null;
    return {
      get current(){return node},
      set current(next:T|null){
        if(next===node)return;
        instance.current?.dispose();
        instance.current=null;
        node=next;
        if(next)instance.current=enable(next,shared);
      }
    };
  },[shared]);
  return {ref,start:async()=>{if(!instance.current)throw Error('Attach the parallax ref first');await instance.current.start()},
    stop:()=>instance.current?.stop(),recenter:()=>instance.current?.recenter(),
    get candidates(){return instance.current?.candidates??[]},
    selectTarget:(x:number,y:number)=>instance.current?.selectTarget(x,y)??false,
    reacquire:()=>instance.current?.reacquire()};
}
