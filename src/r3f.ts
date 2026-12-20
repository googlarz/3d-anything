'use client';
import {useLayoutEffect,useRef} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import type {PerspectiveCamera} from 'three';
import {createController,type Controller,type View} from './dom.js';
import {cameraOwner} from './ownership.js';

export interface HeadTrackingProps {
  enabled?:boolean;
  width:number;
  height?:number;
  controller?:Controller;
  onReady?:(controller:Controller|null)=>void;
}
export function HeadTracking({enabled=true,width,height,controller,onReady}:HeadTrackingProps){
  const camera=useThree(s=>s.camera) as PerspectiveCamera;
  const surface=useThree(s=>s.gl.domElement);
  const invalidate=useThree(s=>s.invalidate);
  const pose=useRef<View>({x:0,y:0,z:.6});
  const ready=useRef(onReady);
  useLayoutEffect(()=>{ready.current=onReady},[onReady]);
  useLayoutEffect(()=>{
    if(!camera.isPerspectiveCamera)throw Error('HeadTracking requires a perspective camera');
    const source=controller??createController(surface);
    const off=source.subscribe(eye=>{pose.current=eye;invalidate()});
    ready.current?.(source);
    return ()=>{
      off();if(!controller)source.dispose();
      ready.current?.(null);invalidate();
    };
  },[camera,surface,controller,invalidate]);
  const owner=useRef<ReturnType<typeof cameraOwner>|null>(null);
  useLayoutEffect(()=>{
    if(!enabled)return;
    const active=owner.current=cameraOwner(camera);
    return ()=>{active.restore();owner.current=null};
  },[camera,enabled]);
  useFrame(({size})=>{
    if(size.width>0&&size.height>0)
      owner.current?.apply(pose.current,width,height??width*size.height/size.width);
  });
  return null;
}
