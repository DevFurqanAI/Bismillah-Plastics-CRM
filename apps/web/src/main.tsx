import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { App, AppError } from './app/App';
import './styles/globals.css';

const root = document.getElementById('root');
if (!root) throw new Error('Application root is missing');
// A data router, because only that can hold back a navigation (useBlocker).
const router = createBrowserRouter([{path:'*',element:<App/>,errorElement:<AppError/>}]);
createRoot(root).render(<StrictMode><RouterProvider router={router}/></StrictMode>);
