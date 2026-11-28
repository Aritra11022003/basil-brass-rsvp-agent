"use client";

import { RotateCcw } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDemo } from "./demo-provider";

/** Identity-free profile control: the public demo has no accounts and no sign-in. */
export function ProfileMenu() {
  const { edited, resetDemo } = useDemo();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Demo host menu"
        className="bg-accent text-accent-foreground focus-visible:ring-ring/50 grid size-10 place-items-center rounded-full text-sm font-semibold outline-none focus-visible:ring-3"
      >
        DH
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col">
            <span className="text-foreground text-sm font-medium">Demo host</span>
            <span className="font-normal">Public demo · no sign-in required</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!edited} onClick={resetDemo}>
          <RotateCcw aria-hidden="true" />
          {edited ? "Reset demo edits" : "No demo edits to reset"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
