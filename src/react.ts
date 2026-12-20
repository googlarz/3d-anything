'use client';
import {createElement,forwardRef,useEffect,useRef,useImperativeHandle,type HTMLAttributes} from 'react';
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
  const ref=useRef<T>(null);
  const instance=useRef<ReturnType<typeof enable>|null>(null);
  useEffect(()=>{
    if(!ref.current)return;
    const current=enable(ref.current,shared);
    instance.current=current;
    return ()=>{current.dispose();instance.current=null};
  },[shared]);
  return {ref,start:async()=>{if(!instance.current)throw Error('Attach the parallax ref first');await instance.current.start()},
    stop:()=>instance.current?.stop(),recenter:()=>instance.current?.recenter(),
    reacquire:()=>instance.current?.reacquire()};
}
