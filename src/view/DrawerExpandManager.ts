import { Platform } from "obsidian";
import { RV } from "../utils/constants.js";

type ExpandableAreaName = "lower" | "right";

export class DrawerExpandManager {
  private containerEl: HTMLElement;
  private onRequestRedraw: () => void;

  private dwellTimer: number | null = null;
  private collapseTimer: number | null = null;
  private isExpanded = false;

  private activeAreaEl: HTMLElement | null = null;
  private pendingTargetEl: HTMLElement | null = null;

  private placeholderEl: HTMLElement | null = null;
  private originalParent: HTMLElement | null = null;
  private originalNextSibling: Node | null = null;
  private portalEl: HTMLElement | null = null;
  private portalBackdropEl: HTMLElement | null = null;
  private portalSvgEl: SVGSVGElement | null = null;
  private portalSvgHostEl: HTMLElement | null = null;

  private boundMouseMove: ((e: MouseEvent) => void) | null = null;
  private boundMouseLeave: ((e: MouseEvent) => void) | null = null;
  private onLinkClick: (path: string) => void;
  private onPlusMinusClick: (btn: HTMLElement) => void;
  private onItemHover: (notePath: string | null) => void;
  private boundPortalScroll = (): void => {
    this.onRequestRedraw();
  };

  private readonly dwellDelayMs = 2000;
  private readonly collapseDelayMs = 220;

  public getPortalSvg(): SVGSVGElement | null {
    return this.portalSvgEl;
  }

  constructor(
    containerEl: HTMLElement,
    onRequestRedraw: () => void,
    onLinkClick: (path: string) => void,
    onPlusMinusClick: (btn: HTMLElement) => void,
    onItemHover: (notePath: string | null) => void
  ) {
    this.containerEl = containerEl;
    this.onRequestRedraw = onRequestRedraw;
    this.onLinkClick = onLinkClick;
    this.onPlusMinusClick = onPlusMinusClick;
    this.onItemHover = onItemHover;
  }

  public setup(): void {
    this.teardown();
    if (Platform.isMobile) return;

    this.boundMouseMove = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target) return;

      // Sjekk om musen er inne i den åpne portalen
      if (this.isExpanded && (this.portalEl?.contains(target) || Boolean(target.closest(".hover-popover")))) {
        this.cancelCollapseTimer();
        return;
      }


      // Finn om musen peker på lower eller right inni containerEl
      const hoveredArea = this.containerEl.contains(target)
        ? target.closest<HTMLElement>(".rv-area.lower, .rv-area.right")
        : null;

      if (hoveredArea && !hoveredArea.classList.contains("rv-area-placeholder")) {
        this.cancelCollapseTimer();

        // Hvis musen flyttet seg til det andre området mens en portal var åpen, lukk den forrige først
        if (this.isExpanded && this.activeAreaEl !== hoveredArea) {
          this.collapse();
        }

        if (!this.isExpanded) {
          if (this.pendingTargetEl !== hoveredArea) {
            this.cancelDwellTimer();
            this.pendingTargetEl = hoveredArea;
          }

          if (this.dwellTimer === null && this.canExpand(hoveredArea)) {
            this.dwellTimer = window.setTimeout(() => {
              this.dwellTimer = null;
              this.pendingTargetEl = null;
              this.expand(hoveredArea);
            }, this.dwellDelayMs);
          }
        }
      } else {
        this.cancelDwellTimer();
        this.pendingTargetEl = null;

        if (this.isExpanded && this.collapseTimer === null) {
          this.collapseTimer = window.setTimeout(() => {
            this.collapseTimer = null;
            this.collapse();
          }, this.collapseDelayMs);
        }
      }
    };

    this.boundMouseLeave = (event: MouseEvent) => {
    const related = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
    if (related && (this.portalEl?.contains(related) || Boolean(related.closest(".hover-popover")))) return;

      this.cancelDwellTimer();
      this.pendingTargetEl = null;

      if (this.isExpanded && this.collapseTimer === null) {
        this.collapseTimer = window.setTimeout(() => {
          this.collapseTimer = null;
          this.collapse();
        }, this.collapseDelayMs);
      }
    };

    document.addEventListener("mousemove", this.boundMouseMove, { passive: true });
    this.containerEl.addEventListener("mouseleave", this.boundMouseLeave, { passive: true });
  }

  public teardown(): void {
    this.cancelDwellTimer();
    this.cancelCollapseTimer();
    this.pendingTargetEl = null;
    this.collapse();

    if (this.boundMouseMove) {
      document.removeEventListener("mousemove", this.boundMouseMove);
      this.boundMouseMove = null;
    }
    if (this.boundMouseLeave) {
      this.containerEl.removeEventListener("mouseleave", this.boundMouseLeave);
      this.boundMouseLeave = null;
    }
  }

  private resolveAreaName(areaEl: HTMLElement): ExpandableAreaName | null {
    if (areaEl.classList.contains("lower")) return "lower";
    if (areaEl.classList.contains("right")) return "right";
    return null;
  }

  private canExpand(areaEl: HTMLElement): boolean {
    const leftDrawer = this.containerEl.closest<HTMLElement>(".mod-left-split, .workspace-drawer.mod-left");
    if (!leftDrawer) return false;

    return areaEl.scrollWidth > areaEl.clientWidth + 2;
  }

  private expand(areaEl: HTMLElement): void {
    const areaName = this.resolveAreaName(areaEl);
    if (!areaName || this.isExpanded || !this.canExpand(areaEl)) return;

    const parent = areaEl.parentElement;
    if (!parent) return;

    // 1. Mål eksakt posisjon, scroll og kolonnebredde før flytting
    const rect = areaEl.getBoundingClientRect();
    const savedScrollLeft = areaEl.scrollLeft;
    const firstCol = areaEl.querySelector<HTMLElement>(`.${RV.COLUMNS}`);
    const colWidth = firstCol?.getBoundingClientRect().width ?? 0;

    if (colWidth > 0) {
      areaEl.style.setProperty("--rv-locked-col-width", `${colWidth}px`);
    }

    // 2. Plassholder i skuffen så gridet ikke hopper
    const placeholder = createDiv({ cls: `rv-area ${areaName} rv-area-placeholder` });
    placeholder.style.width = `${rect.width}px`;
    placeholder.style.height = `${rect.height}px`;
    placeholder.style.visibility = "hidden";

    this.originalParent = parent;
    this.originalNextSibling = areaEl.nextSibling;
    this.placeholderEl = placeholder;
    this.activeAreaEl = areaEl;

    parent.insertBefore(placeholder, areaEl);

    // 3. Bruk områdets faktiske høyde (rect.height) som gulv, slik at det ALDRI krymper ved åpning!
    const containerH = this.containerEl.clientHeight;
    const isNoUpper = this.containerEl.classList.contains("rv-no-upper");
    const heightRatio = areaName === "lower" ? (isNoUpper ? 0.78 : 0.44) : 0.48;
    const maxAvailableH = Math.max(Math.ceil(rect.height), Math.floor(containerH * heightRatio));

    // 4a. Bakgrunnslag bakerst (z-index 98)
    const backdrop = document.body.createDiv({ cls: `${RV.CONTAINER} rv-drawer-portal-backdrop` });
    backdrop.style.top = `${rect.top}px`;
    backdrop.style.left = `${rect.left}px`;
    backdrop.style.maxHeight = `${maxAvailableH}px`;
    this.portalBackdropEl = backdrop;

    // 4b. SVG-lerret i midten (z-index 99) -> foran bakgrunnen, men BAK nodene
    const svgHost = document.body.createDiv({ cls: `view-content ${RV.CONTAINER} rv-portal-svg-host` });
    
    const portalSvg = svgHost.createSvg("svg", { cls: RV.SVG_LAYER });
    this.portalSvgHostEl = svgHost;
    this.portalSvgEl = portalSvg;

    // 4c. Gjennomsiktig node-portal øverst (z-index 100)
    const portal = document.body.createDiv({ cls: `${RV.CONTAINER} rv-drawer-portal` });
    portal.style.top = `${rect.top}px`;
    portal.style.left = `${rect.left}px`;
    portal.style.maxHeight = `${maxAvailableH}px`;

    portal.addEventListener("mouseover", (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(`.${RV.ITEM}`) : null;
      const notePath = target?.getAttribute("data-note-path") ?? null;
      this.onItemHover(notePath);
    }, true);

    portal.addEventListener("mouseout", (event: MouseEvent) => {
      const related = event.relatedTarget instanceof HTMLElement ? event.relatedTarget.closest<HTMLElement>(`.${RV.ITEM}`) : null;
      if (!related) {
        this.onItemHover(null);
      }
    }, true);

    portal.addEventListener("click", (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target) return;

      const plusMinusBtn = target.closest<HTMLElement>(`.${RV.PLUS_MINUS_BTN}`);
      if (plusMinusBtn) {
        event.preventDefault();
        event.stopPropagation();
        this.onPlusMinusClick(plusMinusBtn);
        return;
      }

      const linkEl = target.closest<HTMLElement>(`.${RV.A}`);
      if (linkEl) {
        event.preventDefault();
        event.stopPropagation();
        const path = linkEl.getAttribute("data-href");
        this.collapse();
        if (path) this.onLinkClick(path);
      }
    }, true);

    areaEl.style.height = "auto";
    areaEl.style.maxHeight = `${maxAvailableH}px`;
    areaEl.style.minWidth = `${rect.width}px`;
    areaEl.addClass(RV.DRAWER_EXPANDED);

    portal.appendChild(areaEl);
    areaEl.addEventListener("scroll", this.boundPortalScroll, { passive: true });
    areaEl.scrollLeft = savedScrollLeft;
    this.portalEl = portal;

    const pRect = portal.getBoundingClientRect();
    backdrop.style.width = `${pRect.width}px`;
    backdrop.style.height = `${pRect.height}px`;

    this.isExpanded = true;
    this.onRequestRedraw();
  }

  public syncAfterReflow(): void {
    if (!this.isExpanded || !this.activeAreaEl || !this.placeholderEl) return;

    const newHeight = this.activeAreaEl.getBoundingClientRect().height;
    if (newHeight > 0) {
      this.placeholderEl.style.height = `${newHeight}px`;
    }

    if (this.portalEl && this.portalBackdropEl) {
      const holderRect = this.placeholderEl.getBoundingClientRect();
      this.portalEl.style.top = `${holderRect.top}px`;
      this.portalBackdropEl.style.top = `${holderRect.top}px`;
      const pRect = this.portalEl.getBoundingClientRect();
      this.portalBackdropEl.style.width = `${pRect.width}px`;
      this.portalBackdropEl.style.height = `${pRect.height}px`;
    }
  }

  public collapse(): void {
    if (!this.isExpanded || !this.activeAreaEl) return;

    const areaEl = this.activeAreaEl;
    areaEl.removeEventListener("scroll", this.boundPortalScroll);
    const savedScrollLeft = areaEl.scrollLeft;

    areaEl.removeClass(RV.DRAWER_EXPANDED);
    areaEl.style.removeProperty("height");
    areaEl.style.removeProperty("max-height");
    areaEl.style.removeProperty("min-width");
    areaEl.style.removeProperty("--rv-locked-col-width");

    if (this.originalParent) {
      this.originalParent.insertBefore(areaEl, this.originalNextSibling);
      areaEl.scrollLeft = savedScrollLeft;
    }

    this.onItemHover(null);
    this.portalEl?.remove();
    this.portalEl = null;
    this.portalBackdropEl?.remove();
    this.portalBackdropEl = null;
    this.portalSvgHostEl?.remove();
    this.portalSvgHostEl = null;
    this.portalSvgEl = null;
    this.placeholderEl?.remove();
    this.placeholderEl = null;
    this.activeAreaEl = null;
    this.originalParent = null;
    this.originalNextSibling = null;
    this.isExpanded = false;

    this.onRequestRedraw();
  }

  private cancelDwellTimer(): void {
    if (this.dwellTimer !== null) {
      clearTimeout(this.dwellTimer);
      this.dwellTimer = null;
    }
  }

  private cancelCollapseTimer(): void {
    if (this.collapseTimer !== null) {
      clearTimeout(this.collapseTimer);
      this.collapseTimer = null;
    }
  }
}
