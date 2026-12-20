import {useEffect, useRef, type PointerEvent} from 'react';

export type WorkoutAxis = 'series' | 'exercise';
export type Direction = -1 | 1;
type Swipe = {id: number; x: number; y: number};
type Touch = PointerEvent<HTMLDivElement>;
type Motion = 'series' | 'exercise' | 'boundary' | 'round' | 'drop';

const reducedMotion = '(prefers-reduced-motion: reduce)';
const duration = {series: 180, exercise: 240, boundary: 280, round: 200, drop: 160};

function displacement(start: Swipe, event: Touch) {
  const x = event.clientX - start.x;
  const y = event.clientY - start.y;
  const horizontal = Math.abs(x) > Math.abs(y) * 1.25;
  if (!horizontal && Math.abs(y) <= Math.abs(x) * 1.25) return;
  const distance = horizontal ? x : y;
  const axis: WorkoutAxis = horizontal ? 'exercise' : 'series';
  const direction: Direction = distance < 0 ? 1 : -1;
  return {axis, direction, distance};
}

// Keep pointer movement and animation out of the timer's render loop.
export function useWorkoutMotion(
  preview: (axis: WorkoutAxis, direction: Direction) => string | undefined,
  move: (axis: WorkoutAxis, direction: Direction) => void,
) {
  const panel = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLSpanElement>(null);
  const start = useRef<Swipe | null>(null);
  const animations = useRef<Animation[]>([]);

  function cancel() {
    start.current = null;
    panel.current?.style.removeProperty('--drag-x');
    panel.current?.style.removeProperty('--drag-y');
    if (hint.current) hint.current.textContent = '';
    for (const animation of animations.current) animation.cancel();
    animations.current = [];
  }

  useEffect(() => {
    const preference = window.matchMedia(reducedMotion);
    preference.addEventListener('change', cancel);
    return () => preference.removeEventListener('change', cancel);
  }, []);

  function animate(kind: Motion, direction: Direction) {
    cancel();
    if (!panel.current || window.matchMedia(reducedMotion).matches) return;
    const horizontal = kind === 'exercise' || kind === 'boundary' || kind === 'round';
    const selector = horizontal ? '.training-exercise' : '.training-series, .training-target';
    const transform = horizontal ? `translateX(${direction * 36}px)` : `translateY(${direction * 14}px)`;
    for (const element of panel.current.querySelectorAll(selector)) {
      animations.current.push(element.animate([{opacity: .3, transform}, {opacity: 1, transform: 'none'}],
        {duration: duration[kind], easing: 'cubic-bezier(.2,.8,.2,1)'}));
    }
  }

  function onPointerDown(event: Touch) {
    if (event.pointerType !== 'touch') return;
    cancel();
    if (!event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = {id: event.pointerId, x: event.clientX, y: event.clientY};
  }

  function onPointerMove(event: Touch) {
    if (!start.current || start.current.id !== event.pointerId || !panel.current || !hint.current) return;
    const delta = displacement(start.current, event);
    const label = delta && Math.abs(delta.distance) > 10 && preview(delta.axis, delta.direction);
    hint.current.textContent = label || '';
    const offset = delta && label ? Math.min(20, Math.max(-20, delta.distance * .22)) : 0;
    panel.current.style.setProperty('--drag-x', delta?.axis === 'exercise' ? `${offset}px` : '0px');
    panel.current.style.setProperty('--drag-y', delta?.axis === 'series' ? `${offset}px` : '0px');
  }

  function onPointerUp(event: Touch) {
    if (!start.current || start.current.id !== event.pointerId) return;
    const delta = displacement(start.current, event);
    cancel();
    if (delta && Math.abs(delta.distance) >= 44) move(delta.axis, delta.direction);
  }
  return {panel, hint, animate, swipe: {onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancel}};
}
