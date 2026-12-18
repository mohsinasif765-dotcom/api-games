'use client';

import React, { useRef, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Lottie from 'lottie-react';
import gsap from 'gsap';

interface GameAreaProps {
  multiplier: number;
  isCrashed: boolean;
  status?: string;
  waitingProgress?: number;
  roundId?: string | null;
}

const GameArea: React.FC<GameAreaProps> = ({
  multiplier,
  isCrashed,
  status,
  waitingProgress = 0,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const fillPathRef = useRef<SVGPathElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const animationPhaseRef = useRef(0);
  const targetMultiplierRef = useRef(multiplier);
  const currentXRef = useRef(-8);
  const currentYRef = useRef(-12);
  const multiplierTextRef = useRef<HTMLDivElement>(null);
  const currentMultiplierRef = useRef(1.0);
  const [lottieData, setLottieData] = useState<object | null>(null);
  // Trail-tip offsets from the plane's bottom-left corner, in % of the
  // container. Updated whenever the plane or container resizes, so the
  // trail always ends at the plane's tail — not drifting ahead/behind when
  // the game area is a different size.
  const trailOffsetRef = useRef({ x: 15.5, y: 9.5 });

  useEffect(() => {
    let cancelled = false;
    fetch('/aviator/aviator.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setLottieData(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    targetMultiplierRef.current = multiplier;
  }, [multiplier]);

  // Keep trailOffsetRef in step with the plane's rendered size. The plane is
  // sized as min(42cqmin, 280px), so it scales continuously with the game
  // area; a static %-based offset drifts when the container is resized.
  // tailAnchor says where the trail meets the plane (fraction of its box).
  useEffect(() => {
    const plane = planeRef.current;
    const container = containerRef.current;
    if (!plane || !container) return;
    const tailAnchorX = 0.33; // 33% in from plane's left edge
    const tailAnchorFromTop = 0.78; // 78% down from plane's top edge
    // (plane art's visual tail sits well below centre — not the geometric
    // middle — so the trail tip has to land near the bottom of its box)
    const update = () => {
      const pr = plane.getBoundingClientRect();
      const cr = container.getBoundingClientRect();
      if (cr.width <= 0 || cr.height <= 0) return;
      const wPct = (pr.width / cr.width) * 100;
      const hPct = (pr.height / cr.height) * 100;
      trailOffsetRef.current = {
        x: wPct * tailAnchorX,
        y: hPct * (1 - tailAnchorFromTop),
      };
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(plane);
    ro.observe(container);
    return () => ro.disconnect();
  }, [lottieData]);

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
  const baseLeft = -5;
  const baseBottom = isMobile ? -3 : -12;

  useEffect(() => {
    if (status !== 'in_flight' || isCrashed) {
      if (status === 'waiting') {
        currentXRef.current = baseLeft;
        currentYRef.current = baseBottom;
        currentMultiplierRef.current = 1.0;
        if (planeRef.current) {
          gsap.set(planeRef.current, {
            left: `${baseLeft}%`,
            bottom: `${baseBottom}%`,
            rotation: -5,
            scale: 1,
          });
        }
        if (pathRef.current) pathRef.current.setAttribute('d', '');
        if (fillPathRef.current) fillPathRef.current.setAttribute('d', '');
        if (pathRef.current) pathRef.current.style.opacity = '0';
        if (fillPathRef.current) fillPathRef.current.style.opacity = '0';
      }
      return;
    }

    let frameId: number;
    let lastTime: number = performance.now();

    const renderLoop = (currentTime: number) => {
      const elapsed = currentTime - lastTime;
      const dt = Math.min(Math.max(elapsed / 16.66, 0.01), 3);
      lastTime = currentTime;

      const targetM = targetMultiplierRef.current;
      currentMultiplierRef.current += (targetM - currentMultiplierRef.current) * (0.08 * dt);
      const smoothM = currentMultiplierRef.current;

      const visualProgress = (Math.min(smoothM, 5) - 1) / (Math.min(smoothM, 5) + 0.1);
      animationPhaseRef.current += (0.02 + visualProgress * 0.03) * dt;
      const phase = animationPhaseRef.current;

      const wobbleIntensity = Math.max(0, Math.min(1, (visualProgress - 0.2) * 2));
      const wobbleX = Math.cos(phase * 0.5) * 3 * wobbleIntensity;
      const wobbleY = Math.sin(phase * 0.8) * 12 * wobbleIntensity;

      const maxH = isMobile ? 82 : 92;
      const maxV = isMobile ? 50 : 56;
      const targetLeft =
        baseLeft + visualProgress * maxH + (visualProgress > 0.05 ? wobbleX : 0);
      const targetBottom =
        baseBottom + visualProgress * maxV + (visualProgress > 0.05 ? wobbleY : 0);

      currentXRef.current += (targetLeft - currentXRef.current) * (0.1 * dt);
      currentYRef.current += (targetBottom - currentYRef.current) * (0.1 * dt);

      const capX = isMobile ? 85 : 92;
      const capY = isMobile ? 80 : 90;
      const finalX = Math.min(currentXRef.current, capX);
      const finalY = Math.min(currentYRef.current, capY);

      if (planeRef.current) {
        planeRef.current.style.left = `${finalX}%`;
        planeRef.current.style.bottom = `${finalY}%`;
        planeRef.current.style.transform = `rotate(${-5 + visualProgress * -10}deg)`;
      }

      if (pathRef.current && fillPathRef.current) {
        const { x: offsetX, y: offsetY } = trailOffsetRef.current;
        const trailX = currentXRef.current + offsetX;
        const trailY = 100 - (currentYRef.current + offsetY);
        const qX = trailX * 0.5;
        const qY = 100;

        const d = `M 0, 100 Q ${qX}, ${qY} ${trailX}, ${trailY}`;
        const fillD = `M 0, 100 Q ${qX}, ${qY} ${trailX}, ${trailY} L ${trailX}, 100 L 0, 100 Z`;

        pathRef.current.setAttribute('d', d);
        fillPathRef.current.setAttribute('d', fillD);
        pathRef.current.style.opacity = '1';
        fillPathRef.current.style.opacity = '1';
      }

      if (multiplierTextRef.current) {
        multiplierTextRef.current.innerText = smoothM.toFixed(2) + 'x';
      }

      frameId = requestAnimationFrame(renderLoop);
    };

    frameId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(frameId);
  }, [status, isCrashed, baseLeft, baseBottom, isMobile]);

  const isWaiting = status === 'waiting';

  useEffect(() => {
    if (isCrashed && planeRef.current) {
      gsap.killTweensOf([planeRef.current, glowRef.current]);
      gsap.to(planeRef.current, {
        left: '140%',
        bottom: '140%',
        opacity: 0,
        duration: 0.35,
        ease: 'none',
        overwrite: true,
        immediateRender: true,
      });
      gsap.to(glowRef.current, { opacity: 0, duration: 0.1 });
      gsap.set([pathRef.current, fillPathRef.current], { opacity: 0 });
    }
  }, [isCrashed]);

  useEffect(() => {
    if (!planeRef.current || isCrashed) return;
    if (isWaiting) {
      gsap.fromTo(planeRef.current, { opacity: 0 }, { opacity: 1, duration: 0.5 });
      gsap.set([pathRef.current, fillPathRef.current], { opacity: 0, attr: { d: '' } });
    }
  }, [status, isWaiting, isCrashed]);

  const getThemeColor = (m: number) => {
    if (m < 2) return { main: '#3CAEEA', glow: 'rgba(60, 174, 234, 0.6)', burst: '#0a0b0c' };
    if (m < 10) return { main: '#9b59b6', glow: 'rgba(155, 89, 182, 0.6)', burst: '#1a0b2e' };
    return { main: '#d90429', glow: 'rgba(217, 4, 41, 0.6)', burst: '#2e0b0b' };
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-[#0a0b0c] rounded-2xl overflow-hidden border border-white/10 flex items-center justify-center mx-auto transition-colors duration-500"
      style={{ containerType: 'size' }}
    >
      <div className="absolute inset-0 flex items-center justify-center opacity-20">
        <div className="w-full h-full bg-[radial-gradient(circle_at_center,_#333_1px,_transparent_1px)] bg-[length:50px_50px]" />
      </div>

      <motion.div
        className="absolute inset-0 opacity-40 transition-colors duration-500"
        animate={{
          backgroundImage: [
            'repeating-conic-gradient(from 0deg at 0% 100%, #111 0 5deg, #000 0 10deg)',
            'repeating-conic-gradient(from 360deg at 0% 100%, #111 0 5deg, #000 0 10deg)',
          ],
        }}
        transition={{ repeat: Infinity, duration: 30, ease: 'linear' }}
      />

      <AnimatePresence mode="wait">
        {isWaiting && (
          <motion.div
            key="waiting"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.1 }}
            className="absolute inset-0 z-30 flex flex-col items-center justify-center pointer-events-none"
          >
            <div className="relative flex flex-col items-center">
              {waitingProgress < 0.5 ? (
                <div className="flex flex-col items-center drop-shadow-2xl">
                  <span
                    className="text-white font-black uppercase tracking-[0.2em] mb-2 drop-shadow-lg opacity-80 whitespace-nowrap"
                    style={{ fontSize: 'clamp(0.9rem, 4cqmin, 1.6rem)' }}
                  >
                    FLEW AWAY!
                  </span>
                </div>
              ) : (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/aviator/image.png"
                    alt="Partners"
                    className="h-auto drop-shadow-2xl"
                    style={{ width: 'min(60cqmin, 320px)' }}
                  />
                  <div
                    className="absolute top-[60%] left-1/2 -translate-x-1/2 -translate-y-1/2 h-1.5 bg-gray-800/80 rounded-full overflow-hidden border border-white/5 shadow-[0_0_20px_rgba(0,0,0,0.8)]"
                    style={{ width: 'min(50cqmin, 280px)' }}
                  >
                    <motion.div
                      className="h-full bg-red-600 shadow-[0_0_10px_rgba(220,38,38,0.8)]"
                      initial={{ width: '100%' }}
                      animate={{ width: `${(1 - waitingProgress) * 100}%` }}
                      transition={{ duration: 0.1 }}
                    />
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {!isWaiting && (
        <div className="relative z-10 text-center pointer-events-none">
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[200px] h-[200px] sm:w-[300px] sm:h-[300px] rounded-full blur-[60px] sm:blur-[100px] opacity-40 transition-colors duration-1000"
            style={{ backgroundColor: getThemeColor(multiplier).main }}
          />

          <AnimatePresence mode="wait">
            {isCrashed ? (
              <motion.div
                key="crashed"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col items-center absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full"
              >
                <span
                  className="text-white font-black uppercase tracking-[0.2em] mb-2 drop-shadow-lg opacity-80 whitespace-nowrap"
                  style={{ fontSize: 'clamp(0.9rem, 4cqmin, 1.6rem)' }}
                >
                  FLEW AWAY!
                </span>
                <span
                  className="text-red-600 font-black italic tracking-tighter drop-shadow-[0_0_30px_rgba(217,4,41,0.8)]"
                  style={{ fontSize: 'clamp(2.5rem, 18cqmin, 9rem)' }}
                >
                  {multiplier.toFixed(2)}x
                </span>
              </motion.div>
            ) : (
              <motion.div
                key="active"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-white font-black italic tracking-tighter drop-shadow-[0_0_20px_rgba(255,255,255,0.3)] relative z-10 w-full px-4 overflow-hidden"
                style={{ fontSize: 'clamp(2.25rem, 18cqmin, 9rem)' }}
                ref={multiplierTextRef}
              >
                1.00x
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <div
        ref={glowRef}
        className="absolute blur-[100px] rounded-full opacity-0 w-[400px] h-[400px]"
        style={{ transform: 'translate(-50%, 50%)', willChange: 'left, bottom' }}
      />

      <svg
        viewBox="0 0 100 100"
        className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="trailGradient" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#d90429" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#d90429" stopOpacity="0.6" />
          </linearGradient>
        </defs>
        <path ref={fillPathRef} fill="url(#trailGradient)" className="opacity-0" />
        <path
          ref={pathRef}
          fill="none"
          stroke="#d90429"
          strokeWidth="1.2"
          strokeLinecap="butt"
          className="opacity-0"
        />
      </svg>

      <div
        ref={planeRef}
        className="absolute z-20 pointer-events-none"
        style={{ left: '-8%', bottom: '-12%', opacity: 1, transformOrigin: 'center', willChange: 'left, bottom, transform' }}
      >
        <div
          className="relative h-auto drop-shadow-[0_0_35px_rgba(255,255,255,0.2)] preserve-3d"
          style={{ width: 'min(42cqmin, 280px)' }}
        >
          {lottieData && <Lottie animationData={lottieData} loop className="w-full h-auto" />}
        </div>
      </div>
    </div>
  );
};

export default React.memo(GameArea);