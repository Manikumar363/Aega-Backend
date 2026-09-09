import PageStatus from '../models/pageStatus.js';

export const DEFAULT_PAGES = [
  {
    pageId: 'homepage',
    name: 'Home Page',
    description: 'Manage banner, story, what we do, why aega, commitment, impact and testimonial reviews.',
    isActive: true
  },
  {
    pageId: 'about',
    name: 'About Us Page',
    description: 'Manage about us intro, story, mission, vision, timeline journey, impact kpis, core values and client reviews.',
    isActive: true
  },
  {
    pageId: 'members',
    name: 'Members Page',
    description: 'Manage members hero banner, professional guidelines list, range of services, membership benefits, operational framework, student readiness protocol and client reviews.',
    isActive: true
  },
  {
    pageId: 'university',
    name: 'Universities & Sponsors Page',
    description: 'Manage university hero banner, professional guidelines list, services for university partners, learning path milestones, impact points and client reviews.',
    isActive: true
  },
  {
    pageId: 'public',
    name: 'For The Public Page',
    description: 'Manage public page hero banner, what AEGA does information points, complaint procedures and client reviews.',
    isActive: true
  },
  {
    pageId: 'privacy',
    name: 'Privacy Policy Page',
    description: 'Manage privacy policy page headers, last update date metadata and custom policy items.',
    isActive: true
  },
  {
    pageId: 'terms',
    name: 'Terms of Use Page',
    description: 'Manage terms of use page headers, last update date metadata and custom terms items.',
    isActive: true
  },
  {
    pageId: 'policy',
    name: 'Policy Page',
    description: 'Manage policies (Privacy Policy, Website Policy, Terms of Use, Code of Conduct, Confidentiality Policy, GDPR Policy).',
    isActive: true
  }
];

// Seed or retrieve all page statuses
export const getPageStatuses = async (req, res) => {
  try {
    let pages = await PageStatus.find().sort({ createdAt: 1 });

    if (!pages || pages.length === 0) {
      await PageStatus.insertMany(DEFAULT_PAGES);
      pages = await PageStatus.find().sort({ createdAt: 1 });
    } else if (pages.length < DEFAULT_PAGES.length) {
      // Ensure any newly introduced page definitions are inserted
      for (const def of DEFAULT_PAGES) {
        const exists = pages.some((p) => p.pageId === def.pageId);
        if (!exists) {
          await PageStatus.create(def);
        }
      }
      pages = await PageStatus.find().sort({ createdAt: 1 });
    }

    return res.status(200).json({
      success: true,
      data: pages
    });
  } catch (error) {
    console.error('Error in getPageStatuses:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// Update active/inactive state of a page (Admin Only)
export const updatePageStatus = async (req, res) => {
  try {
    const { pageId } = req.params;
    const { isActive } = req.body;

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        error: 'isActive boolean flag is required'
      });
    }

    let page = await PageStatus.findOne({ pageId });
    if (!page) {
      const defaultInfo = DEFAULT_PAGES.find((p) => p.pageId === pageId) || {
        pageId,
        name: pageId,
        description: ''
      };
      page = new PageStatus({
        ...defaultInfo,
        isActive,
        updatedAt: new Date()
      });
    } else {
      page.isActive = isActive;
      page.updatedAt = new Date();
    }

    await page.save();

    return res.status(200).json({
      success: true,
      data: page,
      message: `Page "${page.name}" marked as ${isActive ? 'ACTIVE' : 'INACTIVE'}.`
    });
  } catch (error) {
    console.error('Error in updatePageStatus:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

// Check single page status (Public)
export const getSinglePageStatus = async (req, res) => {
  try {
    const { pageId } = req.params;
    const page = await PageStatus.findOne({ pageId });
    if (!page) {
      return res.status(200).json({
        success: true,
        data: { pageId, isActive: true }
      });
    }

    return res.status(200).json({
      success: true,
      data: page
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
};
