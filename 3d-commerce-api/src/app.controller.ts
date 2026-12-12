import { Controller, Get, Header } from '@nestjs/common';

@Controller()
export class AppController {
  // API endpoints are not search landing pages; keep asset crawling off this host.
  @Get('robots.txt')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  robots() {
    return 'User-agent: *\nDisallow: /\n';
  }

  @Get()
  getStatus() {
    return {
      status: 'ok',
      service: 'advfx-api',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'advfx-api',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  ready() {
    return {
      status: 'ready',
      service: 'advfx-api',
      timestamp: new Date().toISOString(),
    };
  }
}
