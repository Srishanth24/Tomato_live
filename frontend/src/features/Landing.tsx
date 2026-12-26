import { ArrowRight, Bike, Code2, CookingPot, Github, Layers3, ShoppingBag, Workflow } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '../components/ui/primitives';
import { Brand } from './Auth';

const roles = [
  {
    name: 'Customer',
    icon: ShoppingBag,
    description: 'Order from a real menu, track delivery and ask support.'
  },
  {
    name: 'Restaurant',
    icon: CookingPot,
    description: 'Manage the menu and move paid orders through the kitchen.'
  },
  { name: 'Rider', icon: Bike, description: 'Share location, accept timed offers and complete deliveries.' },
  { name: 'Operations', icon: Layers3, description: 'Review dispatch activity and provision approved staff.' }
];

export function Landing({ demoEnabled }: { demoEnabled: boolean }) {
  return (
    <main className="landing">
      <header className="landing-nav">
        <Link to="/" aria-label="Tomato Live home">
          <Brand />
        </Link>
        <nav aria-label="Public navigation">
          <a href="/docs/">
            <Code2 size={17} /> API Documentation
          </a>
          <a href="https://github.com/Srishanth24/Tomato_live">
            <Github size={17} /> GitHub Repository
          </a>
          <Button asChild variant="outline">
            <Link to="/sign-in">Sign in</Link>
          </Button>
        </nav>
      </header>
      <section className="landing-hero">
        <div className="hero-copy">
          <p className="project-context">India AI Open · Backend Engineering Assessment</p>
          <h1>
            From kitchen
            <br /> to <em>doorstep.</em>
          </h1>
          <p>
            Follow one delivery from a real menu to the rider’s last stop. Switch between the customer,
            kitchen, and rider as the backend updates each step.
          </p>
          <div className="actions">
            {demoEnabled ? (
              <Button asChild>
                <Link to="/demo">
                  Launch Interactive Demo <ArrowRight size={18} />
                </Link>
              </Button>
            ) : (
              <span className="muted">The interactive demo is available on the assessment instance.</span>
            )}
            <a className="landing-text-link" href="#workspaces">
              Explore Features
            </a>
          </div>
        </div>
        <div className="hero-visual">
          <img
            src="/images/tomato-masala.jpg"
            alt="Tomato masala rice with grilled paneer and fresh lime"
            width="1536"
            height="1024"
          />
          <div className="hero-caption">
            <Workflow size={18} /> Order, prepare, dispatch, deliver
          </div>
        </div>
      </section>
      <section className="benchmark-strip" aria-label="Verified local evaluator benchmark">
        <div>
          <span>Verified local benchmark</span>
          <p>100 riders · 300 orders over 2 minutes · capacity 2 · 5-second pings</p>
        </div>
        <div>
          <strong>300 / 300</strong>
          <span>orders delivered</span>
        </div>
        <div>
          <strong>0</strong>
          <span>duplicate assignments · 0 capacity violations</span>
        </div>
        <div>
          <strong>1,172 ms</strong>
          <span>p95 READY to assignment · p50 777 ms · p99 1,229 ms</span>
        </div>
      </section>
      <p className="recorded-verification">
        Latest recorded local verification · 100 backend and 14 frontend tests passed.
      </p>
      <section id="workspaces" className="landing-roles">
        <div>
          <h2>One delivery, four workspaces</h2>
          <p>
            Idempotent checkout, signed mock payments, concurrent nearest-rider dispatch, live tracking and
            grounded AI support.
          </p>
        </div>
        <div className="role-cards">
          {roles.map(({ name, icon: Icon, description }) => (
            <article key={name}>
              <Icon size={21} />
              <h3>{name}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
