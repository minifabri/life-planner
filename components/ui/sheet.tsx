"use client";

import { useEffect, type ReactNode } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Icon } from "@/components/ui/icon";

/**
 * Foglio dal basso su mobile, finestra centrata da `md`, pannello laterale destro da `lg`
 * (iPad in orizzontale, desktop): il contenuto della pagina si sposta a sinistra e resta
 * visibile accanto al dettaglio.
 */
export function Sheet({
  title,
  isOpen,
  onClose,
  children,
}: {
  title: string;
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  useSidePanelFlag(isOpen);
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      isDismissable
      className="fixed inset-0 z-40 flex items-end justify-center bg-scrim md:items-center md:p-6 lg:items-stretch lg:justify-end lg:bg-transparent lg:p-0"
    >
      <Modal className="side-panel max-h-[92dvh] w-full overflow-y-auto rounded-t-[22px] border border-line bg-surface md:max-w-lg md:rounded-[22px] lg:h-dvh lg:max-h-none lg:w-[var(--side-panel-w)] lg:max-w-none lg:rounded-none lg:border-y-0 lg:border-r-0 lg:pt-[env(safe-area-inset-top)]">
        <Dialog className="flex flex-col gap-4 px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-3 outline-none lg:min-h-full">
          <div className="flex items-center justify-between gap-3">
            <Heading slot="title" className="label-mono">
              {title}
            </Heading>
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi"
              className="-mr-2.5 flex size-11 items-center justify-center rounded-xl text-text-2 hover:bg-surface-2 hover:text-text"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/**
 * Segna su `<html>` che un pannello è aperto, così da `lg` il contenuto principale
 * (`.app-main`) lascia spazio al pannello invece di finirci sotto. Conta i pannelli
 * aperti, perché un foglio può aprirne un altro.
 */
function useSidePanelFlag(isOpen: boolean) {
  useEffect(() => {
    if (!isOpen) return;
    const root = document.documentElement;
    const count = Number(root.dataset.sidePanel ?? "0") + 1;
    root.dataset.sidePanel = String(count);
    return () => {
      const next = Number(root.dataset.sidePanel ?? "1") - 1;
      if (next > 0) root.dataset.sidePanel = String(next);
      else delete root.dataset.sidePanel;
    };
  }, [isOpen]);
}
