import { Apple, Coffee, CupSoda, Egg, Fish, Lock, Milk, Wheat, WifiOff, type LucideIcon } from 'lucide-react'

type Tile = { name: string; price: string; icon: LucideIcon; bg: string }

const TILES: Tile[] = [
  { name: 'Milo 400g', price: 'GH₵ 45', icon: Coffee, bg: 'bg-amber-100 text-amber-800' },
  { name: 'Bread', price: 'GH₵ 15', icon: Wheat, bg: 'bg-yellow-100 text-yellow-800' },
  { name: 'Eggs (crate)', price: 'GH₵ 75', icon: Egg, bg: 'bg-orange-100 text-orange-800' },
  { name: 'Coke 50cl', price: 'GH₵ 10', icon: CupSoda, bg: 'bg-red-100 text-red-700' },
  { name: 'Sardines', price: 'GH₵ 18', icon: Fish, bg: 'bg-sky-100 text-sky-800' },
  { name: 'Peak Milk', price: 'GH₵ 12', icon: Milk, bg: 'bg-blue-100 text-blue-800' },
  { name: 'Apples', price: 'GH₵ 8', icon: Apple, bg: 'bg-lime-100 text-lime-800' },
  { name: 'Nescafé', price: 'GH₵ 30', icon: Coffee, bg: 'bg-stone-200 text-stone-800' },
]

const CART = [
  { name: 'Milo 400g', qty: 1, total: 'GH₵ 45' },
  { name: 'Eggs (crate)', qty: 1, total: 'GH₵ 75' },
  { name: 'Coke 50cl', qty: 2, total: 'GH₵ 20' },
]

/** A drawing of the ABS POS selling screen (photo grid, sale, Cash / MoMo / Card). */
export function PosScreenMockup() {
  return (
    <div
      role="img"
      aria-label="ABS POS selling screen: product photos on the left, the sale with Cash, MoMo and Card buttons on the right"
      className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white shadow-xl overflow-hidden"
    >
      <div aria-hidden="true">
        {/* Window bar */}
        <div className="flex items-center justify-between bg-[#166534] px-4 py-2 text-white">
          <span className="text-xs sm:text-sm font-semibold">ABS POS</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] sm:text-xs">
            <WifiOff className="h-3 w-3" />
            No internet · still selling
          </span>
          <Lock className="h-3.5 w-3.5 opacity-80" />
        </div>

        <div className="grid grid-cols-[1.5fr_1fr]">
          {/* Product photos */}
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 p-3 bg-gray-50">
            {TILES.map((tile, i) => {
              const Icon = tile.icon
              return (
                <div
                  key={tile.name}
                  className={`rounded-lg bg-white border border-gray-200 overflow-hidden ${i > 5 ? 'hidden sm:block' : ''}`}
                >
                  <div className={`flex h-10 sm:h-12 items-center justify-center ${tile.bg}`}>
                    <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
                  </div>
                  <div className="px-1.5 py-1">
                    <div className="truncate text-[9px] sm:text-[10px] font-medium text-gray-800">{tile.name}</div>
                    <div className="text-[9px] sm:text-[10px] font-semibold text-[#166534]">{tile.price}</div>
                  </div>
                </div>
              )
            })}
          </div>

          {/* The sale */}
          <div className="flex flex-col border-l border-gray-200 p-3">
            <div className="text-[10px] sm:text-xs font-semibold text-gray-900 mb-2">Sale</div>
            <div className="space-y-1.5 flex-1">
              {CART.map((line) => (
                <div key={line.name} className="flex justify-between gap-2 text-[9px] sm:text-[11px] text-gray-700">
                  <span className="truncate">
                    {line.qty} × {line.name}
                  </span>
                  <span className="shrink-0">{line.total}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-between border-t border-gray-200 pt-2 text-[11px] sm:text-sm font-bold text-gray-900">
              <span>Total</span>
              <span>GH₵ 140</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1">
              {['Cash', 'MoMo', 'Card'].map((label, i) => (
                <span
                  key={label}
                  className={`rounded-md py-1 text-center text-[9px] sm:text-[11px] font-semibold ${
                    i === 0 ? 'bg-[#166534] text-white' : 'bg-[#dcfce7] text-[#166534]'
                  }`}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
