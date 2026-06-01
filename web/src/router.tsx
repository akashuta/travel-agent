import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
import { Protected } from './components/Protected';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Bookings } from './pages/Bookings';
import { BookingDetail } from './pages/BookingDetail';
import { NewBooking } from './pages/NewBooking';
import { Config } from './pages/Config';
import { Nav } from './components/Nav';
import { ToastProvider } from './components/ui/Toast';

const rootRoute = createRootRoute({
  component: () => (
    <ToastProvider>
      <div className="min-h-screen bg-bg text-text">
        <Nav />
        <Outlet />
      </div>
    </ToastProvider>
  ),
});

const index = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => (
    <Protected>
      <Dashboard />
    </Protected>
  ),
});

const login = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: Login,
});

const bookings = createRoute({
  getParentRoute: () => rootRoute,
  path: '/bookings',
  validateSearch: (
    search: Record<string, unknown>,
  ): { status?: string; group?: string } => ({
    status: typeof search.status === 'string' ? search.status : undefined,
    group: typeof search.group === 'string' ? search.group : undefined,
  }),
  component: () => (
    <Protected>
      <Bookings />
    </Protected>
  ),
});

const detail = createRoute({
  getParentRoute: () => rootRoute,
  path: '/bookings/$id',
  component: () => (
    <Protected>
      <BookingDetail />
    </Protected>
  ),
});

const create = createRoute({
  getParentRoute: () => rootRoute,
  path: '/new',
  component: () => (
    <Protected>
      <NewBooking />
    </Protected>
  ),
});

const config = createRoute({
  getParentRoute: () => rootRoute,
  path: '/config',
  component: () => (
    <Protected>
      <Config />
    </Protected>
  ),
});

const routeTree = rootRoute.addChildren([index, login, bookings, detail, create, config]);
export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
