import { createRootRoute, createRoute, createRouter, Outlet, Link } from '@tanstack/react-router';
import { Protected } from './components/Protected';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Bookings } from './pages/Bookings';
import { BookingDetail } from './pages/BookingDetail';
import { NewBooking } from './pages/NewBooking';
import { Config } from './pages/Config';

const rootRoute = createRootRoute({
  component: () => (
    <div>
      <nav className="flex gap-4 p-4 border-b">
        <Link to="/">Dashboard</Link>
        <Link to="/bookings">Bookings</Link>
        <Link to="/new">New</Link>
        <Link to="/config">Config</Link>
      </nav>
      <Outlet />
    </div>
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
