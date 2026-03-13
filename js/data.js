/**
 * data.js — Resume data stored as normalized PostgreSQL-style tables.
 *
 * This file defines the entire "database" that powers the interactive resume.
 * Each table follows a consistent structure:
 *
 *   {
 *     description: string,        — Human-readable table description (shown by \d)
 *     columns: [                  — Column definitions (schema metadata)
 *       { name, type, nullable, desc }
 *     ],
 *     rows: [                     — Row data as positional arrays matching column order
 *       [val0, val1, val2, ...]
 *     ]
 *   }
 *
 * Tables are normalized — achievements reference experience via experience_id,
 * just like a real relational database. This enables JOIN queries.
 *
 * Schema:
 *   about           — Personal info and professional summary (1 row)
 *   experience      — Work history with company, title, dates (10 rows)
 *   achievements    — Key accomplishments per role, FK → experience.id (41 rows)
 *   skills          — Technical skills grouped by category (48 rows)
 *   certifications  — Professional certifications (4 rows)
 *   education       — Academic background (1 row)
 *   publications    — Published books and articles (5 rows)
 *   projects        — Open source and side projects (4 rows)
 */
window.PSQL = window.PSQL || {};

PSQL.schema = {

  // -------------------------------------------------------------------------
  // about — Single-row table with name, title, location, links, and summary.
  // This is the first thing visitors see (auto-run on boot).
  // -------------------------------------------------------------------------
  about: {
    description: 'Personal information and professional summary',
    columns: [
      { name: 'id',       type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'name',     type: 'text',    nullable: false, desc: 'Full name' },
      { name: 'title',    type: 'text',    nullable: false, desc: 'Professional title' },
      { name: 'location', type: 'text',    nullable: false, desc: 'Current location' },
      { name: 'linkedin', type: 'text',    nullable: false, desc: 'LinkedIn profile' },
      { name: 'website',  type: 'text',    nullable: false, desc: 'Personal website' },
      { name: 'summary',  type: 'text',    nullable: false, desc: 'Professional summary' }
    ],
    rows: [
      [
        1,
        'Stephen Brandon',
        'Author & Engineering Manager at Brex',
        'Seattle, WA',
        'linkedin.com/in/stephen-brandon-a4225b7',
        'steve-brandon.com',
        'Army veteran, engineering leader, and author with 20+ years building high-performing teams and shipping meaningful technology. Deep in local-first AI — launching drep-ai for automated code reviews, creating the open-agent-sdk for tool-using agents on personal hardware, and scaling bespoke RAG systems for writers and researchers. Specializes in engineering management, cloud optimization, and data privacy, paired with LLM infrastructure to deliver measurable outcomes that respect cost, privacy, and control.'
      ]
    ]
  },

  // -------------------------------------------------------------------------
  // experience — Work history ordered by recency (id 1 = most recent).
  // end_year is text to allow 'present' as a value.
  // -------------------------------------------------------------------------
  experience: {
    description: 'Work history and career progression',
    columns: [
      { name: 'id',         type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'company',    type: 'text',    nullable: false, desc: 'Company name' },
      { name: 'title',      type: 'text',    nullable: false, desc: 'Job title' },
      { name: 'start_year', type: 'integer', nullable: false, desc: 'Year started' },
      { name: 'end_year',   type: 'text',    nullable: false, desc: "Year ended or 'present'" },
      { name: 'duration',   type: 'text',    nullable: false, desc: 'Length of employment' },
      { name: 'location',   type: 'text',    nullable: true,  desc: 'City, State' }
    ],
    rows: [
      [1,  'Brex',                        'Engineering Manager, Cloud Infrastructure & Data Storage', 2022, 'present', '4 years',          'Seattle, WA'],
      [2,  'Self-employed',               'Author',                                                  2024, 'present', '1 year 8 months',  'Seattle, WA'],
      [3,  'Coffee Meets Bagel',          'Director of Engineering',                                 2016, '2022',    '6 years',          null],
      [4,  'Sparkcentral',                'DevOps Team Lead',                                        2015, '2016',    '1 year',           null],
      [5,  'Stitch Fix',                  'Lead DevOps Engineer',                                    2014, '2015',    '1 year',           null],
      [6,  'Off Base Productions',        'Senior DevOps Engineer',                                  2014, '2014',    '<1 year',          null],
      [7,  'Community Health Systems',    'Team Lead, Application Operations',                       2013, '2014',    '1 year',           null],
      [8,  'AMSI',                        'Regional IT Manager',                                     2010, '2013',    '3 years',          null],
      [9,  'Computer Sciences Corporation', 'System Analyst',                                        2006, '2009',    '3 years',          null],
      [10, 'C&C Computer Services',       'Senior Technician',                                       2003, '2006',    '3 years',          null]
    ]
  },

  // -------------------------------------------------------------------------
  // achievements — Key accomplishments per role.
  // Foreign key: experience_id → experience.id (enables JOIN queries).
  // -------------------------------------------------------------------------
  achievements: {
    description: 'Key accomplishments per role',
    columns: [
      { name: 'id',            type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'experience_id', type: 'integer', nullable: false, desc: 'FK to experience.id' },
      { name: 'description',   type: 'text',    nullable: false, desc: 'Achievement detail' }
    ],
    rows: [
      // Brex (experience_id = 1)
      [1,  1, 'Adopted agentic coding workflows with Claude Code in day-to-day development; became go-to advocate across engineering'],
      [2,  1, "Built Brex's first internal MCP so developers can query the monorepo, surface best practices, kick off Bazel builds, and streamline onboarding"],
      [3,  1, 'Founded the Data Storage team and standardized fleet operations with living runbooks and lightweight AI diagnostics'],
      [4,  1, 'Consolidated hundreds of RDS PostgreSQL instances into a manageable, high-performance fleet with shared observability and automated remediation'],
      [5,  1, 'Created Temporal workflows that coordinate complex, multi-phase database upgrades with zero downtime and reproducible guardrails'],
      [6,  1, 'Led a cross-functional program delivering regional database disaster recovery, materially improving fault tolerance and RTO/RPO across AWS regions'],
      [7,  1, 'Reduced AWS infrastructure costs by more than 60% year over year through architecture reviews, rightsizing efforts, and targeted cost modeling'],
      [8,  1, 'Partnered with Finance to align cloud spend with business priorities and give leadership forward-looking visibility into infra investment'],
      [9,  1, 'Helped multiple engineers grow from Senior to Staff and coached others through transitions into Engineering Management'],
      [10, 1, 'Drove technical strategy and multi-quarter planning for critical platform initiatives in partnership with product, security, data, and finance leaders'],

      // Author (experience_id = 2)
      [11, 2, 'Published three nonfiction books on engineering management, AWS cost optimization, and data privacy'],
      [12, 2, 'Co-writes science fiction romance and romantasy novels under the pen name E.S. Brandon'],

      // Coffee Meets Bagel (experience_id = 3)
      [13, 3, 'Created deployment process utilizing Jenkins, Ansible, AWS'],
      [14, 3, 'Built real-time event streaming system utilizing Golang and Kinesis'],
      [15, 3, 'Regular cost reduction switching from on-demand EC2 to Spot Fleets with autoscaling on custom metrics'],
      [16, 3, 'Rebuilt all database layers for larger throughput including ElasticSearch, Redis Cluster, Cassandra, Postgres'],
      [17, 3, 'Created analytics platform to track user events in-house using Flask, SQS, MySQL RDS, Data Pipeline, and Redshift'],
      [18, 3, 'Introduced Docker, Kubernetes, Consul into the ecosystem'],
      [19, 3, 'Built ELK stack to centralize logging'],
      [20, 3, 'Managed all Site Reliability, DevOps, QA engineers and their respective Team Leads'],
      [21, 3, 'Created internal toolsets with Elixir'],
      [22, 3, 'Started simian army project (Janitor, Chaos)'],

      // Sparkcentral (experience_id = 4)
      [23, 4, 'Created Ansible playbooks for deployment and scaling with AMI, Autoscaling Groups, and Jenkins'],
      [24, 4, 'Built and maintained Cassandra, Kafka, Redis, and other data stores'],
      [25, 4, 'Migrated platform from monolithic legacy stack to microservice architecture'],
      [26, 4, 'Authored deployment infrastructure for seamless deployments in all environments'],

      // Stitch Fix (experience_id = 5)
      [27, 5, 'Developed tools to deploy servers via Rake and Web UI (Rails) with Chef'],
      [28, 5, 'Built and maintained Redis Sentinel & Redis Pods for application use'],
      [29, 5, 'Upgraded and maintained multiple Postgres Databases for the engineering team'],
      [30, 5, 'Developed company Dashboards feeding from RabbitMQ to display application highlights'],

      // Off Base Productions (experience_id = 6)
      [31, 6, 'Maintained multiple sites and centralized logging with Elasticsearch, Logstash, and Kibana'],
      [32, 6, 'Deployed and maintained cloud-based systems via EC2, S3, Route 53, and other AWS services'],

      // Community Health Systems (experience_id = 7)
      [33, 7, 'Managed deployment of multiple development clusters managed with Chef'],
      [34, 7, 'Designed and implemented automation tools with Ruby and Bash'],

      // AMSI (experience_id = 8)
      [35, 8, 'Designed and implemented a helpdesk for over 800 users and 700 pieces of equipment'],
      [36, 8, 'Created virtualized infrastructure migrating 2 dozen servers and 600 workstations with VMware, netting ~$100,000 cost reduction in year 1'],
      [37, 8, 'Transitioned 15+ sites during the largest automotive retail acquisition in Tennessee'],
      [38, 8, 'Designed network topology across MPLS with EIGRP and HSRP for redundancy'],

      // Computer Sciences Corporation (experience_id = 9)
      [39, 9, 'Supported 12+ major health systems including critical servers and operating room workstations'],
      [40, 9, 'Oversaw creation and maintenance of more than 50,000 Active Directory user accounts'],

      // C&C Computer Services (experience_id = 10)
      [41, 10, 'Developed and maintained help desk solutions for SMBs in the Middle Tennessee area']
    ]
  },

  // -------------------------------------------------------------------------
  // skills — Technical skills with category grouping and proficiency levels.
  // Categories: databases, cloud, infrastructure, languages, observability,
  //             ai, leadership, frameworks
  // -------------------------------------------------------------------------
  skills: {
    description: 'Technical skills and proficiency levels',
    columns: [
      { name: 'id',          type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'name',        type: 'text',    nullable: false, desc: 'Skill name' },
      { name: 'category',    type: 'text',    nullable: false, desc: 'Skill category' },
      { name: 'proficiency', type: 'text',    nullable: false, desc: 'expert, advanced, or intermediate' }
    ],
    rows: [
      // Databases
      [1,  'PostgreSQL',          'databases',      'expert'],
      [2,  'Redis',               'databases',      'expert'],
      [3,  'Cassandra',           'databases',      'advanced'],
      [4,  'ElasticSearch',       'databases',      'advanced'],
      [5,  'MongoDB',             'databases',      'advanced'],
      [6,  'MySQL',               'databases',      'advanced'],
      [7,  'Redshift',            'databases',      'intermediate'],

      // Cloud
      [8,  'AWS',                 'cloud',          'expert'],
      [9,  'EC2',                 'cloud',          'expert'],
      [10, 'RDS',                 'cloud',          'expert'],
      [11, 'S3',                  'cloud',          'expert'],
      [12, 'Kinesis',             'cloud',          'advanced'],
      [13, 'CloudWatch',          'cloud',          'advanced'],
      [14, 'Route 53',            'cloud',          'advanced'],

      // Infrastructure
      [15, 'Docker',              'infrastructure', 'expert'],
      [16, 'Kubernetes',          'infrastructure', 'expert'],
      [17, 'Ansible',             'infrastructure', 'expert'],
      [18, 'Terraform',           'infrastructure', 'advanced'],
      [19, 'Chef',                'infrastructure', 'advanced'],
      [20, 'Jenkins',             'infrastructure', 'expert'],
      [21, 'Temporal',            'infrastructure', 'advanced'],
      [22, 'Kafka',               'infrastructure', 'advanced'],
      [23, 'Consul',              'infrastructure', 'advanced'],

      // Languages
      [24, 'Go',                  'languages',      'advanced'],
      [25, 'Python',              'languages',      'advanced'],
      [26, 'Elixir',              'languages',      'advanced'],
      [27, 'Ruby',                'languages',      'advanced'],
      [28, 'Bash',                'languages',      'expert'],
      [29, 'JavaScript',          'languages',      'intermediate'],

      // Observability
      [30, 'Grafana',             'observability',  'expert'],
      [31, 'ELK Stack',           'observability',  'expert'],
      [32, 'Graphite',            'observability',  'advanced'],
      [33, 'Nagios',              'observability',  'advanced'],
      [34, 'Datadog',             'observability',  'advanced'],

      // AI & LLMs
      [35, 'Claude Code',         'ai',             'expert'],
      [36, 'MCP',                 'ai',             'expert'],
      [37, 'RAG',                 'ai',             'advanced'],
      [38, 'LLM Infrastructure',  'ai',             'advanced'],
      [39, 'LLaMA',               'ai',             'advanced'],
      [40, 'OpenAI API',          'ai',             'advanced'],

      // Leadership
      [41, 'Engineering Management',       'leadership', 'expert'],
      [42, 'Cost Optimization',            'leadership', 'expert'],
      [43, 'Team Building',                'leadership', 'expert'],
      [44, 'Technical Strategy',           'leadership', 'expert'],
      [45, 'Cross-functional Leadership',  'leadership', 'expert'],

      // Frameworks
      [46, 'Flask',               'frameworks',     'advanced'],
      [47, 'Rails',               'frameworks',     'intermediate'],
      [48, 'Bazel',               'frameworks',     'advanced']
    ]
  },

  // -------------------------------------------------------------------------
  // certifications — Professional certifications with issuing organization.
  // -------------------------------------------------------------------------
  certifications: {
    description: 'Professional certifications',
    columns: [
      { name: 'id',     type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'name',   type: 'text',    nullable: false, desc: 'Certification name' },
      { name: 'issuer', type: 'text',    nullable: false, desc: 'Issuing organization' }
    ],
    rows: [
      [1, 'Network+',  'CompTIA'],
      [2, 'Security+', 'CompTIA'],
      [3, 'Project+',  'CompTIA'],
      [4, 'CCNA v5',   'Cisco']
    ]
  },

  // -------------------------------------------------------------------------
  // education — Academic background.
  // -------------------------------------------------------------------------
  education: {
    description: 'Academic background',
    columns: [
      { name: 'id',          type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'institution', type: 'text',    nullable: false, desc: 'School name' },
      { name: 'degree',      type: 'text',    nullable: false, desc: 'Degree type' },
      { name: 'field',       type: 'text',    nullable: false, desc: 'Field of study' },
      { name: 'start_year',  type: 'integer', nullable: false, desc: 'Start year' },
      { name: 'end_year',    type: 'integer', nullable: false, desc: 'End year' }
    ],
    rows: [
      [1, 'Western Governors University', "Bachelor's", 'Network and System Administration', 2007, 2009]
    ]
  },

  // -------------------------------------------------------------------------
  // publications — Published books and articles.
  // -------------------------------------------------------------------------
  publications: {
    description: 'Published books and articles',
    columns: [
      { name: 'id',    type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'title', type: 'text',    nullable: false, desc: 'Publication title' },
      { name: 'type',  type: 'text',    nullable: false, desc: 'nonfiction or fiction' }
    ],
    rows: [
      [1, 'Scaling up Startups: Year One Operations', 'nonfiction'],
      [2, 'Mastering AWS Cost Management: A Comprehensive Guide to Reducing Costs', 'nonfiction'],
      [3, 'Deploying Microservices with Ansible', 'nonfiction'],
      [4, 'Cloudforecast Case Study', 'nonfiction'],
      [5, 'Mastering Engineering Management: Your Comprehensive Guide to Balancing Leadership, Technical Skills, and Team Success in Tech', 'nonfiction']
    ]
  },

  // -------------------------------------------------------------------------
  // projects — Open source and side projects with tech stacks.
  // -------------------------------------------------------------------------
  projects: {
    description: 'Open source and side projects',
    columns: [
      { name: 'id',           type: 'integer', nullable: false, desc: 'Primary key' },
      { name: 'name',         type: 'text',    nullable: false, desc: 'Project name' },
      { name: 'description',  type: 'text',    nullable: false, desc: 'What it does' },
      { name: 'technologies', type: 'text',    nullable: false, desc: 'Tech stack used' }
    ],
    rows: [
      [1, 'drep-ai',           'Automated code reviews using local-first AI',                          'AI, Python, Local LLMs'],
      [2, 'open-agent-sdk',    'Open-source SDK for tool-using AI agents on personal hardware',        'Python, LLMs, Tool Use'],
      [3, 'Brex Internal MCP', 'Developer tool for monorepo queries, best practices, and Bazel builds', 'MCP, TypeScript'],
      [4, 'RAG Systems',       'Bespoke retrieval-augmented generation systems for writers and researchers', 'RAG, Python, Vector DBs']
    ]
  }
};


// ---------------------------------------------------------------------------
// Schema helper functions — used by the autocomplete system in terminal.js
// ---------------------------------------------------------------------------

/**
 * Returns an array of all table names in the schema.
 * @returns {string[]} Table names (e.g., ['about', 'experience', ...])
 */
PSQL.getTableNames = function() {
  return Object.keys(PSQL.schema);
};

/**
 * Returns column names for a specific table.
 * @param {string} tableName — The table to look up
 * @returns {string[]} Column names, or empty array if table doesn't exist
 */
PSQL.getColumnNames = function(tableName) {
  const table = PSQL.schema[tableName];
  if (!table) return [];
  return table.columns.map(c => c.name);
};

/**
 * Returns all unique column names across every table in the schema.
 * Used by autocomplete when the target table isn't yet known.
 * @returns {string[]} Deduplicated column names from all tables
 */
PSQL.getAllColumnNames = function() {
  const names = new Set();
  for (const table of Object.values(PSQL.schema)) {
    for (const col of table.columns) {
      names.add(col.name);
    }
  }
  return Array.from(names);
};
