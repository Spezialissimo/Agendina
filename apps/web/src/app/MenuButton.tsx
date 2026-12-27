import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { placeList } from './placePopup.ts'

/** How far the menu stays from the window's edges. */
const MARGIN = 8

interface Item {
  key: string
  label: ReactNode
  /** It takes something away. */
  danger?: boolean
  onChoose: () => void
}

/** A button that opens a menu under it. `name` is the button's, `menuName` the menu's. */
export function MenuButton({
  name,
  menuName,
  className,
  menuClassName = '',
  align = 'left',
  disabled = false,
  items,
  children,
}: {
  name: string
  menuName: string
  className?: string
  menuClassName?: string
  /** The side of the button that the menu is in line with. */
  align?: 'left' | 'right'
  disabled?: boolean
  items: readonly Item[]
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={name}
        title={name}
        aria-haspopup="menu"
        aria-expanded={open}
        // Not `disabled`, which would drop the focus.
        aria-disabled={disabled || undefined}
        onClick={() => {
          setOpen(!open && !disabled)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          setOpen(!disabled)
        }}
      >
        {children}
      </button>
      {open && (
        <Menu
          name={menuName}
          className={menuClassName}
          align={align}
          items={items}
          button={button}
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

/** The open menu, which has the focus. Outside the page, which would cut it off. */
function Menu({
  name,
  className,
  align,
  items,
  button,
  onClose,
}: {
  name: string
  className: string
  align: 'left' | 'right'
  items: readonly Item[]
  button: RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const close = useEffectEvent(onClose)

  useLayoutEffect(() => {
    const element = menu.current
    const anchor = button.current?.getBoundingClientRect()
    if (element === null || anchor === undefined) return
    const { left, top, height } = placeList({
      size: { width: element.offsetWidth, height: element.offsetHeight },
      button: anchor,
      align,
      bounds: {
        left: MARGIN,
        top: MARGIN,
        right: window.innerWidth - MARGIN,
        bottom: window.innerHeight - MARGIN,
      },
    })
    element.style.left = `${String(left)}px`
    element.style.top = `${String(top)}px`
    element.style.maxHeight = `${String(height)}px`
    element.querySelector('button')?.focus({ preventScroll: true })
  }, [button, align])

  // What moves the button away from it closes it, and so does a press elsewhere, also a finger's.
  useEffect(() => {
    const elsewhere = (event: Event) => {
      const target = event.target
      if (target instanceof Node) {
        if (menu.current?.contains(target) === true) return
        // The button closes it itself.
        if (event.type === 'pointerdown' && button.current?.contains(target) === true) return
      }
      close()
    }
    window.addEventListener('pointerdown', elsewhere, true)
    window.addEventListener('scroll', elsewhere, true)
    window.addEventListener('resize', elsewhere)
    return () => {
      window.removeEventListener('pointerdown', elsewhere, true)
      window.removeEventListener('scroll', elsewhere, true)
      window.removeEventListener('resize', elsewhere)
    }
  }, [button])

  const onKeyDown = (event: KeyboardEvent) => {
    const buttons = [...(menu.current?.querySelectorAll('button') ?? [])]
    const at = buttons.findIndex((each) => each === document.activeElement)
    if (event.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus()
    else if (event.key === 'ArrowUp') buttons.at(at <= 0 ? -1 : at - 1)?.focus()
    else if (event.key === 'Home') buttons[0]?.focus()
    else if (event.key === 'End') buttons.at(-1)?.focus()
    else if (event.key === 'Escape' || event.key === 'Tab') {
      button.current?.focus()
      onClose()
      // Tab goes on from the button.
      if (event.key === 'Tab') return
    } else return
    event.preventDefault()
  }

  return createPortal(
    <div
      ref={menu}
      className={`popup menu ${className}`}
      role="menu"
      aria-label={name}
      onKeyDown={onKeyDown}
    >
      {items.map(({ key, label, danger, onChoose }) => (
        <button
          key={key}
          type="button"
          role="menuitem"
          data-danger={danger || undefined}
          tabIndex={-1}
          onClick={() => {
            // The item goes, and what it opens gives the focus back to where it was.
            button.current?.focus({ preventScroll: true })
            onClose()
            onChoose()
          }}
        >
          {label}
        </button>
      ))}
    </div>,
    document.body,
  )
}
