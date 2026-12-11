"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SidebarSimple, SignOut, User } from "@phosphor-icons/react";
import { useAuthStore } from "@/stores/auth-store";
import { useQueueStore } from "@/stores/queue-store";
import { useWorkflowStore } from "@/stores/workflow-store";
import { getNavigationForRole, isNavItemActive } from "@/lib/navigation";
import {
  canAccessSpendAndTracker,
  filterByProjectAccess,
  getRoleLabel,
  isManagementRole,
} from "@/lib/roles";
import { getStuckTaskRows } from "@/lib/stuck-tracker";
import { navIconMap } from "@/lib/nav-icons";
import { NotificationsPanel } from "./notifications-panel";
import styles from "./sidebar.module.css";

const SIDEBAR_COLLAPSED_KEY = "smm-sidebar-collapsed";

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

interface SidebarProps {
  open?: boolean;
  onNavigate?: () => void;
}

export function Sidebar({ open = false, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const currentUser = useAuthStore((s) => s.currentUser);
  const logout = useAuthStore((s) => s.logout);
  const workflowCount = useWorkflowStore((s) =>
    currentUser ? s.getActiveCountForUser(currentUser) : 0
  );
  const isManagement = currentUser ? isManagementRole(currentUser.role) : false;
  const aiQueueCount = useQueueStore((s) =>
    filterByProjectAccess(currentUser, s.tasks).filter(
      (task) =>
        task.status === "queued" ||
        task.status === "in_progress" ||
        task.status === "error"
    ).length
  );
  const navItems = currentUser ? getNavigationForRole(currentUser.role) : [];
  const users = useAuthStore((s) => s.users);
  const tasks = useWorkflowStore((s) => s.tasks);
  const stuckHotCount =
    currentUser && canAccessSpendAndTracker(currentUser.role)
      ? getStuckTaskRows(filterByProjectAccess(currentUser, tasks), users).filter(
          (row) => row.isHot
        ).length
      : 0;
  const queueBadgeCount = isManagement
    ? workflowCount + aiQueueCount
    : workflowCount;

  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const handleLogout = () => {
    logout();
    router.push("/login");
  };

  return (
    <aside
      className={`${styles.sidebar} ${open ? styles.sidebarOpen : ""} ${
        collapsed ? styles.sidebarCollapsed : ""
      }`}
    >
      <div className={styles.logoRow}>
        <div className={styles.logo}>
          <div className={styles.logoText}>SMM Content</div>
          <div className={styles.logoSub}>UX-прототип</div>
        </div>
        <button
          type="button"
          className={styles.collapseBtn}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Раскрыть меню" : "Скрыть меню"}
          title={collapsed ? "Раскрыть меню" : "Скрыть меню"}
          onClick={toggleCollapsed}
        >
          <SidebarSimple
            size={18}
            weight={collapsed ? "regular" : "duotone"}
            aria-hidden
          />
        </button>
      </div>

      <nav className={styles.nav}>
        {navItems.map((item) => {
          const isActive = isNavItemActive(
            pathname,
            item.href,
            currentUser?.role
          );
          const Icon = navIconMap[item.icon];

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`${styles.navItem} ${isActive ? styles.active : ""}`}
              title={item.label}
              onClick={onNavigate}
            >
              <Icon
                size={20}
                weight={isActive ? "fill" : "regular"}
                className={styles.navIcon}
              />
              <span className={styles.navLabel}>{item.label}</span>
              {item.href === "/queue" && queueBadgeCount > 0 && (
                <span className={styles.navBadge}>{queueBadgeCount}</span>
              )}
              {item.href === "/stuck" && stuckHotCount > 0 && (
                <span className={styles.navBadge}>{stuckHotCount}</span>
              )}
            </Link>
          );
        })}
      </nav>

      {currentUser && (
        <div className={styles.account}>
          <div className={styles.accountInfo}>
            <div className={styles.avatar}>
              {getInitials(currentUser.name) || <User size={18} weight="bold" />}
            </div>
            <div className={styles.accountText}>
              <div className={styles.accountName}>{currentUser.name}</div>
              <div className={styles.accountEmail}>{currentUser.email}</div>
              <div className={styles.accountRole}>
                {getRoleLabel(currentUser.role)}
              </div>
            </div>
            <NotificationsPanel />
          </div>
          <button className={styles.logoutBtn} onClick={handleLogout}>
            <SignOut size={16} weight="bold" />
            <span className={styles.logoutLabel}>Выйти</span>
          </button>
        </div>
      )}
    </aside>
  );
}
