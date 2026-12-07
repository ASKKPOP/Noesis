/**
 * The admin site's UI kit (system.<domain>, eKlotho EMR design). Pages import from here:
 *   import { PageHeader, Card, DataTable, StatTile, EmptyState, StatusTag, toast } from '@/components/system';
 * Calls to the Grid go through `systemFetch` (lib/system-api.ts) or `useSystemData` (lib/use-system-data.ts);
 * a page's help goes into HELP (lib/system-help.ts).
 */
export { SystemShell, useSystemUser, signOut } from './SystemShell';
export { PageHeader, type PageHeaderProps } from './PageHeader';
export { Card, type CardProps } from './Card';
export { Button, type ButtonProps, type ButtonVariant } from './Button';
export { DataTable, Pagination, type DataColumn, type DataTableProps, type PaginationProps } from './DataTable';
export { StatTile, type StatTileProps } from './StatTile';
export { EmptyState, type EmptyStateProps } from './EmptyState';
export { StatusTag, type StatusTone } from './StatusTag';
export { Notice } from './Notice';
export { SideDrawer, type SideDrawerProps } from './SideDrawer';
export { Modal, type ModalProps } from './Modal';
export { SystemToaster, toast } from './Toaster';
export { NotificationBell } from './NotificationBell';
export { HelpDrawer, type HelpDrawerProps } from './HelpDrawer';
export { AccountMenu, initialsOf } from './AccountMenu';
export { HeaderIconButton, type HeaderIconButtonProps } from './HeaderIconButton';
export { useFocusTrap } from './use-focus-trap';
