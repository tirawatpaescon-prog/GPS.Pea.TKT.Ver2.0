import React, { useState, useEffect, useCallback } from 'react';
import { Zap, MapPin, ChevronRight, ShieldCheck, Download, Share2, Sparkles, X } from 'lucide-react';

interface SplashScreenProps {
  onComplete: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('กำลังเริ่มต้นระบบ PEA GPS SEARCH...');
  const [isExiting, setIsExiting] = useState(false);

  // PWA Install Prompt state
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstructions, setShowInstructions] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);

  const handleEnterAppDirectly = useCallback(() => {
    try {
      sessionStorage.setItem('pea_splash_completed', 'true');
      localStorage.setItem('pea_splash_completed', 'true');
      localStorage.setItem('pea_splash_last_shown', Date.now().toString());
    } catch {}
    setIsExiting(true);
    setTimeout(() => {
      onComplete();
    }, 180);
  }, [onComplete]);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as any).standalone === true ||
      document.referrer.includes('android-app://');

    if (isStandalone) {
      setIsInstalled(true);
    }

    const interval = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) {
          clearInterval(interval);
          return 100;
        }

        const next = prev + 10;
        if (next >= 100) {
          clearInterval(interval);
          setStatusText('ระบบพร้อมใช้งาน 100%');
          setTimeout(() => {
            handleEnterAppDirectly();
          }, 180);
          return 100;
        }

        if (next < 40) {
          setStatusText('กำลังโหลดฐานข้อมูลพิกัดผู้ใช้ไฟ...');
        } else if (next < 80) {
          setStatusText('เตรียมระบบค้นหาด่วน 0ms...');
        } else {
          setStatusText('ระบบพร้อมใช้งาน 100%');
        }
        return next;
      });
    }, 35);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [handleEnterAppDirectly]);

  const handleTriggerInstall = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setTimeout(() => {
          handleEnterAppDirectly();
        }, 400);
      }
      setDeferredPrompt(null);
    } else {
      setShowInstructions(true);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[9999] bg-slate-950 text-slate-100 flex flex-col items-center justify-between p-6 overflow-y-auto overflow-x-hidden select-none transition-all duration-200 ${
        isExiting ? 'opacity-0 scale-105 pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Background Rings & Grid */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(14,165,233,0.15)_0%,rgba(15,23,42,0.95)_70%)] pointer-events-none" />
      <div className="absolute inset-0 opacity-20 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none" />

      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-purple-600/20 rounded-full blur-3xl pointer-events-none animate-pulse" />
      <div className="absolute bottom-1/4 left-1/2 -translate-x-1/2 translate-y-1/2 w-80 h-80 bg-sky-500/20 rounded-full blur-3xl pointer-events-none animate-pulse" />

      {/* Top Header Badge & Skip Button */}
      <div className="relative z-10 w-full max-w-sm flex items-center justify-between gap-2 pt-2">
        <div className="flex items-center gap-2 bg-slate-900/80 backdrop-blur-md px-3.5 py-1.5 rounded-full border border-sky-500/30 text-sky-300 text-xs font-semibold shadow-lg shadow-sky-950/50">
          <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="truncate">PEA.TKT SMART GPS</span>
        </div>

        <button
          type="button"
          onClick={handleEnterAppDirectly}
          className="bg-slate-900/90 hover:bg-slate-800 text-sky-300 border border-sky-400/40 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer transition-all active:scale-95 shadow-md flex items-center gap-1"
        >
          <span>ข้ามเข้าสู่แอป</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Center Graphic & Title Section */}
      <div className="relative z-10 my-auto flex flex-col items-center text-center max-w-sm w-full py-4">
        <div className="relative w-56 h-56 sm:w-64 sm:h-64 mb-4 flex items-center justify-center">
          <div className="absolute inset-0 rounded-full border-2 border-dashed border-sky-500/40 p-2 pointer-events-none animate-spin [animation-duration:20s]" />
          <div className="absolute inset-3 rounded-full border border-purple-500/30 border-t-purple-400 p-2 pointer-events-none animate-spin [animation-duration:15s] [animation-direction:reverse]" />
          <div className="absolute inset-4 rounded-3xl bg-gradient-to-br from-sky-500/20 via-purple-500/20 to-indigo-500/20 blur-md" />

          <div className="relative w-48 h-48 sm:w-56 sm:h-56 rounded-2xl overflow-hidden border-2 border-sky-400/60 shadow-2xl shadow-sky-500/30 bg-slate-900">
            <img
              src="/splash.jpg"
              alt="PEA GPS SEARCH"
              className="w-full h-full object-cover"
            />
          </div>

          <div className="absolute -top-2 -right-2 bg-slate-900/90 text-amber-300 border border-amber-500/40 p-2 rounded-xl shadow-lg backdrop-blur-md animate-bounce [animation-duration:3s]">
            <Zap className="w-5 h-5 fill-amber-300" />
          </div>

          <div className="absolute -bottom-2 -left-2 bg-slate-900/90 text-sky-400 border border-sky-500/40 p-2 rounded-xl shadow-lg backdrop-blur-md animate-bounce [animation-duration:3.5s]">
            <MapPin className="w-5 h-5" />
          </div>
        </div>

        <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-sky-300 via-purple-200 to-sky-400 font-display drop-shadow-[0_2px_10px_rgba(14,165,233,0.3)]">
          PEA GPS SEARCH
        </h1>

        <p className="text-xs sm:text-sm text-sky-200/80 font-medium mt-1 mb-1">
          ระบบค้นหาพิกัดผู้ใช้ไฟฟ้า กฟส.ท่าคันโท
        </p>
      </div>

      {/* Bottom Action & Progress Area */}
      <div className="relative z-10 w-full max-w-sm flex flex-col items-center gap-3 pb-2">
        <div className="w-full bg-slate-900/90 border border-slate-800 p-2.5 rounded-2xl backdrop-blur-md shadow-xl">
          <div className="flex justify-between items-center text-xs mb-1.5">
            <span className="text-slate-400 font-medium truncate pr-2">{statusText}</span>
            <span className="text-sky-400 font-black font-mono">{progress}%</span>
          </div>

          <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden p-0.5 border border-slate-800/80">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-indigo-500 to-purple-500 rounded-full transition-all duration-100"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {showInstructions && (
          <div className="w-full bg-slate-900/95 border border-sky-500/40 rounded-2xl p-3.5 text-left text-xs shadow-xl relative overflow-hidden">
            <button
              onClick={() => setShowInstructions(false)}
              className="absolute top-2 right-2 text-slate-400 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sky-300 font-bold mb-2">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>วิธีเพิ่มลงในหน้าจอหลัก (How to Install):</span>
            </div>
            <div className="text-[11px] text-slate-300 space-y-2 leading-relaxed">
              <p className="flex items-start gap-1.5">
                <span className="bg-sky-500/20 text-sky-300 font-bold px-1.5 py-0.5 rounded text-[10px]">iOS / Safari</span>
                <span>กดปุ่ม <Share2 className="w-3.5 h-3.5 inline text-sky-400 mx-0.5" /> ด้านล่างจอ ➡️ เลือก <b>"เพิ่มไปยังหน้าจอหลัก" (Add to Home Screen)</b></span>
              </p>
              <p className="flex items-start gap-1.5">
                <span className="bg-purple-500/20 text-purple-300 font-bold px-1.5 py-0.5 rounded text-[10px]">Android / Chrome</span>
                <span>กดเมนู 3 จุด 🌐 มุมบน ➡️ เลือก <b>"ติดตั้งแอป"</b> หรือ <b>"เพิ่มลงในหน้าจอโฮม"</b></span>
              </p>
            </div>
          </div>
        )}

        {isInstalled ? (
          <button
            type="button"
            onClick={handleEnterAppDirectly}
            className="w-full py-3 px-6 rounded-2xl bg-gradient-to-r from-sky-500 via-purple-600 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-bold text-sm shadow-lg shadow-sky-500/25 border border-sky-300/30 flex items-center justify-center gap-2 group cursor-pointer active:scale-98 transition-all"
          >
            <span>เข้าสู่แอปพลิเคชัน (Enter WebApp)</span>
            <ChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
          </button>
        ) : (
          <div className="w-full space-y-2">
            <button
              type="button"
              onClick={handleTriggerInstall}
              className="w-full py-3 px-5 rounded-2xl bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-sky-500/25 border border-sky-300/30 flex items-center justify-center gap-2 group cursor-pointer active:scale-98 transition-all"
            >
              <Download className="w-4 h-4 text-sky-200" />
              <span>ติดตั้งบนหน้าจอหลัก</span>
            </button>

            <button
              type="button"
              onClick={handleEnterAppDirectly}
              className="w-full py-2.5 px-5 rounded-2xl bg-slate-900/80 hover:bg-slate-800/90 text-slate-300 hover:text-white font-semibold text-xs sm:text-sm border border-slate-700/80 flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition-all"
            >
              <span>เข้าสู่ระบบโดยไม่ติดตั้ง</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
