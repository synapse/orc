---
name: react-code-style
description: Writes and refactors React code the way a careful human maintainer would. Use when creating or editing React components, hooks, views, widgets, or store slices; when a component file is growing or mixing responsibilities; when placing shared logic in utils/hooks; when adding SCSS files next to components; or when the output risks looking machine-generated.
---

# React Code Style

## Overview

Apply one consistent, human-looking React style to every file you touch. The rules below are mechanical on purpose: you can check each one against the diff, and a reviewer can see the style is deliberate rather than accidental.

Machine-written React tends to fail in predictable ways: one giant component, JSX squeezed onto one line, dozens of classnames inline, styles in template strings, helper logic buried in the component body, and interfaces packed on a single line. This skill removes all of those tells. If the repository already has its own conventions or a Prettier/ESLint config, those win over any rule below.

## When to Use

- Writing a new component, widget, view, hook, util, or store slice
- Refactoring or splitting an existing component
- Adding styles to a component
- Reviewing a React diff for style consistency

## Project Structure

```
src/
├── components/   # small, generic, reusable pieces (Button, Modal, Avatar)
├── widgets/      # composite blocks built from components (Sidebar, TaskBoard)
├── views/        # route/screen level composition, one folder per page
├── store/        # state slices, selectors, actions
├── utils/        # pure, framework-free helpers
└── hooks/        # reusable React hooks
```

Ownership rules:

| Folder | Belongs there | Does not belong there |
| --- | --- | --- |
| `components/` | Leaf UI, no business rules | Data fetching, routing, page layout |
| `widgets/` | Composed UI with local interactivity | Route entry points |
| `views/` | Screen layout, data wiring, route params | Reusable presentation |
| `store/` | State slices, selectors, actions | JSX, DOM access |
| `utils/` | Pure functions, formatters, constants | Hooks, JSX, React imports |
| `hooks/` | Reusable stateful logic | Pure formatters |

If a file needs two of these, it belongs to the one that owns the behavior it mostly contains.

## Folder + File Convention

Every component, widget, and view lives in its own folder with a co-located SCSS file and a barrel re-export.

```
components/ProductCard/
├── ProductCard.tsx
├── ProductCard.scss
└── index.ts
```

`index.ts`:

```ts
export { ProductCard } from './ProductCard';
```

Imports then stay clean: `import { ProductCard } from '@/components/ProductCard';`

Rules:

- One exported component per file. Small private sub-components stay in the same file only if they are not reused.
- File, folder, and component share the exact same PascalCase name.
- Hooks are `use-thing.ts` in `hooks/`; utils are `kebab-case.ts` in `utils/`.
- No `styles.css`, no `.module.scss` unless the project already uses CSS modules everywhere.

## The Rules

### 1. Wrap JSX returns in parentheses

```tsx
// Do
return (
  <section className="profile">
    <h1 className="profile__name">{name}</h1>
  </section>
);

// Don't
return <section className="profile"><h1 className="profile__name">{name}</h1></section>;
```

Single-line JSX on one line is a style tell. Always multi-line, always parenthesized. Early returns that are a bare element also get parentheses.

### 2. Split large components

A component file past roughly 150 lines of JSX, or with more than ~3 responsibilities, gets split. Extract:

- each repeated chunk → `components/`
- each self-contained block with its own state → `widgets/`
- pure helpers → `utils/`
- stateful logic → `hooks/`

A file that grows past 250 lines is a defect, not a judgment call. Split it before you finish.

### 3. Extract anything with more than 1–2 classnames

If an element inside a component carries 3+ classnames, or a subtree with 2+ classnames repeats, or conditional classname concatenation appears, that subtree becomes its own component. Do this only if this element pattern is repeated elsewhere and can be reused.

```tsx
// Don't — 4 classnames, conditional string, inline logic
<div className={`card ${isActive ? 'card--active' : ''} card--shadow card--rounded`}>
  <h2 className="card__title card__title--large">{title}</h2>
</div>

// Do — extracted, readable
<Card
  title={title}
  active={isActive}
  variant="shadow"
/>
```

Extrapolate the same complexity signal to: nested ternaries in JSX, `&&` chains longer than one condition, inline `.map()` whose body renders more than two elements, and props lists longer than ~8 entries. Each of those is a signal the file wants another component, not more clever code.

### 4. Blank lines between steps

Inside a component: a blank line between every statement group, every conditional block, and every `return`.

```tsx
const total = items.reduce(sumPrice, 0);
const isEmpty = total === 0;

if (isEmpty) {
  return (
    <p className="cart__empty">Your cart is empty.</p>
  );
}

return (
  <CartSummary total={total} />
);
```

Exception: the `useState` / `useReducer` declarations at the very top of the component go one after another with no blank lines between them.

```tsx
export function CartPanel() {
  const [items, setItems] = useState<Item[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = useMemo(() => items.reduce(sumPrice, 0), [items]);

  ...
}
```

Hook order is fixed: state, then derived values, then effects, then handlers, then render.

### 5. JSDoc every non-component function

Every function that is not a React component gets a JSDoc block, including utils, hooks, store actions, and module-level callbacks.

```ts
/**
 * Formats a price in cents into a localized currency string.
 *
 * @param cents - Amount in the smallest currency unit.
 * @param currency - ISO 4217 code, defaults to USD.
 * @returns Human-readable price, e.g. "$12.40".
 */
export function formatPrice(cents: number, currency = 'USD'): string {
  ...
}
```

Short inline event handlers declared inside a component body (`handleClose`, `handleSubmit`) are exempt when the name already states intent. If the handler needs a comment to be understood, the comment is a JSDoc.

Components get a one-line purpose comment only when the name is not self-explanatory. No JSDoc on JSX components — keep the file focused.

### 6. One key per line

Any object or interface with more than a few entries is written vertically. This applies unconditionally to interfaces and to any object literal spanning more than two keys.

```ts
// Do
interface ProductCardProps {
  id: string;
  name: string;
  price: number;
  isFeatured: boolean;
  onSelect: (id: string) => void;
}

const DEFAULT_CHART_OPTIONS = {
  responsive: true,
  maintainAspectRatio: false,
  animation: {
    duration: 300,
    easing: 'easeOutQuart',
  },
  scales: {
    x: { grid: { display: false } },
    y: { beginAtZero: true },
  },
};

// Don't
interface ProductCardProps { id: string; name: string; price: number; }
const DEFAULT_CHART_OPTIONS = { responsive: true, maintainAspectRatio: false, animation: { duration: 300 } };
```

Short destructured props in a signature stay inline. Long ones go multi-line, one prop per line, trailing comma included.

### 7. Reusable logic belongs in `utils/` or `hooks/`

Nothing reusable stays trapped in a component body.

```tsx
// Don't
export function OrderList({ orders }: OrderListProps) {
  const total = orders.reduce((sum, order) => sum + order.amount, 0);
  const formatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(total);
  ...
}

// Do
import { formatPrice } from '@/utils/format-price';
import { useOrderTotal } from '@/hooks/use-order-total';

export function OrderList({ orders }: OrderListProps) {
  const total = useOrderTotal(orders);
  ...
}
```

Decision rule: needs React state/effects/refs → `hooks/`. Pure in, pure out → `utils/`. Used once and tied to this component → keep it local.

## Reference Component

This file follows every rule above.

`components/ProductCard/ProductCard.tsx`:

```tsx
import { useState } from 'react';

import { formatPrice } from '@/utils/format-price';
import { useCart } from '@/hooks/use-cart';

import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';

import './ProductCard.scss';

interface ProductCardProps {
  id: string;
  name: string;
  price: number;
  isFeatured: boolean;
  onSelect: (id: string) => void;
}

export function ProductCard({ id, name, price, isFeatured, onSelect }: ProductCardProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { addItem } = useCart();

  const handleAdd = async () => {
    setIsAdding(true);
    setError(null);

    try {
      await addItem(id);
    } catch {
      setError('Could not add this item to your cart.');
    } finally {
      setIsAdding(false);
    }
  };

  if (error) {
    return (
      <p className="product-card__error">{error}</p>
    );
  }

  return (
    <article className="product-card">
      <header className="product-card__header">
        <h3 className="product-card__name">{name}</h3>
        {isFeatured && <Badge label="Featured" tone="accent" />}
      </header>

      <p className="product-card__price">{formatPrice(price)}</p>

      <footer className="product-card__footer">
        <Button
          label="Add to cart"
          variant="primary"
          isLoading={isAdding}
          onClick={handleAdd}
        />
        <Button
          label="Details"
          variant="ghost"
          onClick={() => onSelect(id)}
        />
      </footer>
    </article>
  );
}
```

`components/ProductCard/ProductCard.scss`:

```scss
.product-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem;
  border: 1px solid var(--color-border);
  border-radius: 0.5rem;

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  &__name {
    margin: 0;
    font-size: 1rem;
  }

  &__price {
    margin: 0;
    color: var(--color-text-muted);
  }

  &__footer {
    display: flex;
    gap: 0.5rem;
  }

  &__error {
    color: var(--color-danger);
  }
}
```

## SCSS Convention

- One SCSS file per component, imported only by that component.
- Root class = kebab-case of the component name. Children use `&__element` BEM. Modifiers use `&--modifier`.
- Nesting stops at three levels. Deeper means the element wants to be a component.
- Colors, spacing, radii, and z-index come from CSS custom properties or a shared token file. No hardcoded hex values in component styles.
- No `!important`, no `#id` selectors, no element selectors outside the component root.
- Inline `style={{}}` is reserved for runtime-computed values (widths, transforms). Everything else is in the SCSS file.

## Checklist

Before finishing, verify every line:

- [ ] Folders are exactly `components/ widgets/ views/ store/ utils/ hooks/`
- [ ] Each component/widget/view has its own folder: `.tsx`, `.scss`, `index.ts`
- [ ] Every JSX `return` uses parentheses and multi-line formatting
- [ ] No component file over ~150 lines of JSX; nothing over 250 lines
- [ ] No element with 3+ classnames or repeated subtree with 2+ that is reused elsewhere (one-off elements may stay inline)
- [ ] Blank line between statements, conditions, and returns
- [ ] `useState` block is contiguous at the top of the component
- [ ] Every non-component function has a JSDoc
- [ ] Interfaces and multi-key objects are one key per line
- [ ] Reusable helpers live in `utils/`, reusable stateful logic in `hooks/`
- [ ] SCSS has no hardcoded colors; nesting max three levels
