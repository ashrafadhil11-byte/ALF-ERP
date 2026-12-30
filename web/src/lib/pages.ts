// Every page of the ERP and where it lives. While the migration runs, a page links to its React route
// once it is converted and approved (`react: true`), and to the old /admin/*.html page until then.
export type PageFile =
    | 'super-dashboard.html' | 'shipments.html' | 'booking.html' | 'status-update.html' | 'delivery.html'
    | 'consolidation.html' | 'customers.html' | 'crm.html' | 'accounts.html' | 'warehouse.html'
    | 'attendance.html' | 'create-user.html' | 'branches.html' | 'integrations.html' | 'activity.html' | 'reports.html' | 'main-office.html' | 'messages.html' | 'pickups.html' | 'summary.html' | 'backups.html' | 'assistant.html' | 'todo.html' | 'suppliers.html' | 'pos.html' | 'stock.html' | 'visitors.html';

type Page = { file: PageFile; path: string; react: boolean };

export const PAGES: Page[] = ([
    'super-dashboard', 'shipments', 'booking', 'status-update', 'delivery', 'consolidation', 'customers', 'crm',
    'accounts', 'warehouse', 'attendance', 'create-user', 'branches', 'integrations', 'activity', 'reports', 'main-office', 'messages', 'pickups', 'summary', 'backups', 'assistant', 'todo', 'suppliers', 'pos', 'stock', 'visitors'
] as const).map(name => ({ file: `${name}.html` as PageFile, path: `/${name}`, react: false }));

/** Converted pages (flip `react` to true here when a page is approved). */
// Keep in step with REACT_PAGES in admin/components/sidebar.js (the old pages' menu).
export const CONVERTED = new Set<PageFile>(['activity.html', 'crm.html', 'status-update.html', 'customers.html', 'integrations.html', 'super-dashboard.html', 'attendance.html', 'warehouse.html', 'create-user.html', 'delivery.html', 'booking.html', 'branches.html', 'consolidation.html', 'shipments.html', 'accounts.html', 'reports.html', 'main-office.html', 'messages.html', 'pickups.html', 'summary.html', 'backups.html', 'assistant.html', 'todo.html', 'suppliers.html', 'pos.html', 'stock.html', 'visitors.html']);
PAGES.forEach(p => { p.react = CONVERTED.has(p.file); });

/** The browser-tab title of each page (same as the old pages' <title>). */
export const TITLES: Record<PageFile, string> = {
    'super-dashboard.html': 'Home', 'shipments.html': 'All shipments', 'booking.html': 'Book a shipment', 'status-update.html': 'Update status',
    'delivery.html': 'Deliveries', 'consolidation.html': 'Loads', 'customers.html': 'Customers', 'crm.html': 'WhatsApp',
    'accounts.html': 'Accounts', 'warehouse.html': 'Warehouse', 'attendance.html': 'Attendance', 'create-user.html': 'Staff & users',
    'branches.html': 'Branches', 'integrations.html': 'Integrations', 'activity.html': 'Activity log', 'reports.html': 'Reports', 'main-office.html': 'Main Office', 'messages.html': 'Messages', 'pickups.html': 'Pickups', 'summary.html': 'Daily summary', 'backups.html': 'Backups', 'assistant.html': 'Farah · AI', 'todo.html': 'To-do', 'suppliers.html': 'Suppliers & agents', 'pos.html': 'POS', 'stock.html': 'Stock', 'visitors.html': 'Tracking visitors'
};

export const pageByFile = (file: string) => PAGES.find(p => p.file === file);
export const pageByPath = (path: string) => PAGES.find(p => p.path === path);
/** Where a link to this page goes right now. */
export const hrefFor = (file: PageFile): { to: string } | { href: string } => {
    const p = pageByFile(file)!;
    return p.react ? { to: p.path } : { href: `/admin/${p.file}` };
};

/** One plain sentence under each page's name: what you do here. Pages left out show no header (Home, chat). */
export const PURPOSE: Partial<Record<PageFile, string>> = {
    'shipments.html': 'Find any shipment, open it, edit, print labels or share on WhatsApp.',
    'booking.html': 'Book a new shipment at the counter: sender, receiver, boxes, price and payment.',
    'status-update.html': 'Scan or type AWB numbers, choose the new status, save.',
    'delivery.html': 'Shipments out for delivery: deliver, take the photo / signature, or report a problem.',
    'stock.html': 'Cargo in the branch now, until it is sent out.',
    'consolidation.html': 'Put shipments into a load (MAWB, bag, container), number the boxes, send and receive.',
    'customers.html': 'Every customer: details, past shipments, money owed and loyalty points.',
    'crm.html': 'Message customers on WhatsApp and follow up leads.',
    'accounts.html': 'Pick a group below: customer money, our spending, cash, prices & stock, bookkeeping.',
    'warehouse.html': 'Cargo: shipments in the warehouse and receiving. Materials: packing stock, prices and branch requests.',
    'attendance.html': 'Check in and out, see your days, ask for leave.',
    'create-user.html': 'Add staff, give them a branch and a role, reset access.',
    'branches.html': 'Branches and offices: address, phone, currency, codes.',
    'integrations.html': 'Connect carriers, Al-Farha Online and the AI. Keys stay on the server.',
    'activity.html': 'Who did what, and when.',
    'reports.html': 'Charts and exports for any period and branch.',
    'main-office.html': 'Approve requests, pay, and close cash for the whole company (PIN needed).',
    'pickups.html': 'Customer pickup requests: record, give to a driver, mark picked up.',
    'summary.html': "One day's numbers: bookings, money in and out, what is still waiting.",
    'backups.html': 'Nightly copies of all data. Download one, or back up now.',
    'suppliers.html': 'Agents and suppliers we pay: contacts, services, terms and how much we owe each.',
    'visitors.html': 'Customers who open the tracking site: how many, from where, and which shipments.',
    'pos.html': 'Sell packing materials at the counter and print a small receipt.',
    'todo.html': 'Your own list. Only you see it. Farah can add to it too.'
};
