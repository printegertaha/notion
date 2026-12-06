"use client";

import { forwardRef } from "react";

/**
 * Single-line-by-default textarea that wraps and grows vertically with its content.
 * Uses CSS `field-sizing: content` with a CSS Grid mirror fallback for older browsers.
 */
const AutoGrowTextarea = forwardRef(function AutoGrowTextarea(
  {
    value = "",
    placeholder = "",
    className = "",
    textareaClassName = "",
    dir,
    style,
    onChange,
    onKeyDown,
    onEnter,
    ...rest
  },
  ref,
) {
  const displayValue = value || placeholder || "";

  return (
    <div
      className={`growable-textarea-wrap ${className}`}
      data-replicated-value={displayValue}
      dir={dir}
      style={style}
    >
      <textarea
        ref={ref}
        rows={1}
        value={value}
        dir={dir}
        placeholder={placeholder}
        onChange={(e) => {
          if (e.target.value.includes("\n") || e.target.value.includes("\r")) {
            e.target.value = e.target.value.replace(/[\r\n]+/g, " ");
          }
          onChange?.(e);
        }}
        onKeyDown={(e) => {
          if (onEnter && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onEnter(e);
          }
          onKeyDown?.(e);
        }}
        className={`auto-grow-textarea block w-full bg-transparent outline-none p-0 ${textareaClassName}`}
        {...rest}
      />
    </div>
  );
});

export default AutoGrowTextarea;
