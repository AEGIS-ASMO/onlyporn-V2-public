#!/usr/bin/env node

require('dotenv').config();

const serveHTTP = require('./server-sdk');
const addonInterface = require('./addon');

serveHTTP(addonInterface, {
  port: process.env.PORT || 49581,
});