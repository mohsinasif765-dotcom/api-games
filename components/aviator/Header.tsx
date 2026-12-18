'use client';

import React from 'react';
import { ArrowLeft, Menu } from 'lucide-react';

type HeaderProps = {
  balance: number;
  onMenu?: () => void;
  onBack?: () => void;
};

const Header: React.FC<HeaderProps> = ({ balance, onMenu, onBack }) => (
  <header className="flex items-center justify-between px-4 py-1 bg-[#1B1C1D] border-b border-white/5 flex-shrink-0">
    <div className="flex items-center gap-2">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="text-white p-1 hover:bg-zinc-800 rounded transition-colors"
          aria-label="Back"
        >
          <ArrowLeft size={22} />
        </button>
      )}
      <h1 className="text-aviator-red text-2xl font-black italic tracking-tighter">Aviator</h1>
    </div>

    <div className="flex items-center gap-4">
      <div className="flex items-center gap-2">
        <span className="text-aviator-green font-bold text-lg">
          {Math.floor(balance).toLocaleString('en-US')}
        </span>
        <span className="text-zinc-400 text-sm font-medium uppercase tracking-wider">coins</span>
      </div>

      {onMenu && (
        <button
          type="button"
          onClick={onMenu}
          className="text-white p-1 hover:bg-zinc-800 rounded transition-colors"
          aria-label="Menu"
        >
          <Menu size={24} />
        </button>
      )}
    </div>
  </header>
);

export default Header;