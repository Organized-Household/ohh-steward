import nextConfig from 'eslint-config-next';
import root from '../../eslint.config.mjs';

const config = [...root, ...nextConfig];

export default config;
