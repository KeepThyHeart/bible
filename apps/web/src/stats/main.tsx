import { render } from 'preact';
import { App } from './App';
import { createApi } from './api';
import { createMockApi } from './mockApi';
import './stats.css';

// The sample-data API is for dev builds only; production always talks to the server.
const mock = import.meta.env.DEV && new URLSearchParams(location.search).get('mock') === '1';
const root = document.getElementById('app');
if (root) render(<App api={mock ? createMockApi() : createApi()} />, root);
